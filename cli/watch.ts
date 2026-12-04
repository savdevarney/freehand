#!/usr/bin/env node
/**
 * freehand watch: the watcher, on your computer. It watches the e-ink device's folders as Google
 * Drive for desktop (or any sync app) keeps them on disk, and when new pages or marks have synced
 * and the folder has gone quiet, it runs your command: read the pages, start an agent, anything.
 * Nothing goes through GitHub, and no token is needed. The rules are the freehand script's own
 * (src/watch.ts), so both watchers behave alike.
 *
 *   freehand watch [--config <file>] [--once | --install | --status]
 *        from a config (default ~/.freehand/config.yml; cli/config.ts says what goes in it): notebooks,
 *        marks and repos, each with its own step (cli/steps.ts). This is the way to start: with a
 *        repo's paper.yml saying placed_by: local, sending and reading back both run here.
 *   freehand watch <folder>... --run "<command>" [--state <file>] [--quiet <minutes>] [--every <seconds>]
 *                  [--exclude a.note,b.note] [--alive <inbox folder>] [--once | --install]
 *        one command for any change, for wiring things yourself
 *   freehand watch --uninstall
 *
 *   --install   macOS: the same watch, one check a minute in the background (a launch agent)
 *   --status    what a config watches, and what it has handled so far
 *
 *   <folder>    a folder of notebooks or marked PDFs, on disk (for a Supernote syncing to Google
 *               Drive: Supernote/Note, and the Document folders you mark PDFs in). Its own files
 *               only, not its subfolders, as with the script's FOLDER_IDS.
 *   --run       run by /bin/sh once per batch of changes, with FREEHAND_CHANGED (a JSON list of the
 *               paths that changed) and FREEHAND_TEXT (the same in words) in its environment.
 *               Exit 0 and the changes are handled; anything else and they're tried again after
 *               five minutes.
 *   --state     where it remembers the last change handled (default ~/.freehand/watch.json)
 *   --alive     your freehand inbox folder, on disk: while this watcher runs it keeps a small
 *               freehand-watcher.json there, and the freehand script leaves the pages to it
 *   --once      one check, then exit (for cron or launchd); otherwise every --every seconds (30)
 *
 * It polls instead of waiting for file-system events: a sync app's events are unreliable (Drive
 * for desktop's streaming mode shows files before their contents arrive), events are lost while a
 * laptop sleeps, and listing a few folders every 30 seconds costs nothing.
 *
 * Written with Effect (a spike: docs/proposals/effect-watch-spike.md). Stopping it with Ctrl-C or
 * SIGTERM interrupts the loop cleanly: scratch folders are removed and a check that was cut short
 * saves nothing, so it runs again next time.
 */
import * as Cause from 'effect/Cause'
import * as Console from 'effect/Console'
import * as Data from 'effect/Data'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Schedule from 'effect/Schedule'
import * as Command from '@effect/platform/Command'
import * as FileSystem from '@effect/platform/FileSystem'
import * as NodeContext from '@effect/platform-node/NodeContext'
import * as NodeRuntime from '@effect/platform-node/NodeRuntime'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  aliveFile, check, commandAction, folderSource, jsonStateStore, keyedStateStore, noHeartbeat, stateLayer, Heartbeat, run,
  type CheckError, type Platform, type State, type StateError,
} from './watcher.ts'
import { DEFAULT_CONFIG, readConfig, type ConfigError } from './config.ts'
import { marksStep, pagesStep, repoSender, type RepoState } from './steps.ts'
import { expand } from './place.ts'

// ---------------------------------------------------------------------------------------------
// Running in the background on macOS: a launch agent that runs one check a minute.

export const AGENT_LABEL = 'dev.freehand.watch'
const agentPath = (): string => join(homedir(), 'Library', 'LaunchAgents', `${AGENT_LABEL}.plist`)

/**
 * The launch agent: this same command with --once, every minute, logging to ~/.freehand/watch.log.
 * launchd starts programs with a bare PATH (/usr/bin:/bin:...), which would miss uv and whatever a
 * `then:` runs (claude, say), so the agent keeps the PATH it was installed from.
 */
export function launchAgent(program: readonly string[], logFile: string, path = process.env.PATH ?? ''): string {
  const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${AGENT_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${program.map((a) => `    <string>${esc(a)}</string>`).join('\n')}
  </array>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>${esc(path)}</string></dict>
  <key>StartInterval</key><integer>60</integer>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>${esc(logFile)}</string>
  <key>StandardErrorPath</key><string>${esc(logFile)}</string>
</dict>
</plist>
`
}

/** launchctl, when a failure is fine to ignore (not loaded yet, or already gone). */
const launchctlQuietly = (...args: string[]): Effect.Effect<void, never, Platform> =>
  Command.exitCode(Command.make('launchctl', ...args)).pipe(Effect.ignore)

// ---------------------------------------------------------------------------------------------

/** The command line is wrong. `detail` says what; the usage line follows unless `showUsage` is false. */
export class UsageError extends Data.TaggedError('UsageError')<{ detail?: string; showUsage?: boolean }> {
  get message(): string { return this.detail ?? 'usage' }
}

const USAGE = 'usage: freehand watch [--config <file>] [--once | --install | --status] | <folder>... --run "<command>" [--state <file>] [--quiet <minutes>] [--every <seconds>] [--exclude a.note,b.note] [--alive <inbox folder>] [--once | --install] | --uninstall'
const VALUED = new Set(['--run', '--state', '--quiet', '--every', '--exclude', '--alive', '--config'])

/**
 * A watch, put together: one check, how often, and the command line launchd would run. `check` is a
 * recipe: building a Setup runs nothing, and the loop, `--once` and the tests all run it their own way.
 */
export interface Setup {
  check: Effect.Effect<void, CheckError, Platform>
  everyMs: number
  program: string[]
  describe: string
  status?: Effect.Effect<unknown, StateError, Platform>
}

const self = (): string => fileURLToPath(import.meta.url)

/** From a config: a watcher each for notebooks and marks, and a sender for repos. */
export function fromConfig(file: string): Effect.Effect<Setup, ConfigError, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const c = yield* readConfig(file)
    const quietMs = c.quietMinutes * 60000
    const pagesState = keyedStateStore<State>(c.state, 'pages', { lastSeen: null })
    const marksState = keyedStateStore<State>(c.state, 'marks', { lastSeen: null })
    const repoState = keyedStateStore<RepoState>(c.state, 'repos', {})
    // Each watcher gets its own source, action and state, by providing them to the same `check`.
    const watchers: [string, Effect.Effect<unknown, CheckError, Platform>][] = []
    if (c.notebooks.length) {
      watchers.push(['pages', check(quietMs).pipe(Effect.provide(Layer.mergeAll(
        folderSource(c.notebooks, c.exclude, '.note'), pagesStep(c.pages.state, c.pages.then), stateLayer(pagesState), noHeartbeat)))])
    }
    if (c.marks.length) {
      watchers.push(['marks', check(quietMs).pipe(Effect.provide(Layer.mergeAll(
        folderSource(c.marks, c.exclude, '.mark'), marksStep(c.marksThen), stateLayer(marksState), noHeartbeat)))])
    }
    const repos = Effect.gen(function* () {
      const sender = repoSender(c.repos, c.drive!, c.settings, yield* repoState)
      for (const r of yield* sender.check(yield* Effect.clockWith((clock) => clock.currentTimeMillis))) yield* Console.log(`watch: sent what was due in ${r}`)
    })
    // Each part on its own: one failing never holds back the others, and is tried again next time.
    const alone = (kind: string, part: Effect.Effect<unknown, { message: string }, Platform>): Effect.Effect<void, never, Platform> =>
      part.pipe(Effect.asVoid, Effect.catchAllCause((cause) => Console.log(`watch ${kind}: ${explain(cause)}`)))
    const beat = c.alive
      ? Effect.flatMap(Heartbeat, (h) => Effect.flatMap(Effect.clockWith((clock) => clock.currentTimeMillis), (now) => h.beat(now))).pipe(Effect.provide(aliveFile(c.alive)))
      : Effect.void
    return {
      check: Effect.gen(function* () {
        yield* beat
        for (const [kind, w] of watchers) yield* alone(kind, w)
        if (c.repos.length) yield* alone('repos', repos)
      }),
      everyMs: c.everySeconds * 1000,
      program: [process.execPath, self(), '--config', file, '--once'],
      describe: [c.notebooks.length && `notebooks in ${c.notebooks.join(', ')}`, c.marks.length && `marks in ${c.marks.join(', ')}`,
        c.repos.length && `repos ${c.repos.join(', ')}`].filter(Boolean).join('; '),
      status: Effect.gen(function* () {
        return { config: file, ...c, handled: { pages: yield* (yield* pagesState).load, marks: yield* (yield* marksState).load, repos: yield* (yield* repoState).load } }
      }),
    }
  })
}

/** What a failure says, short: a typed failure by its message, a bug by what it threw. */
const explain = (cause: Cause.Cause<unknown>): string => {
  const failure = Cause.failureOption(cause)
  if (Option.isSome(failure)) return (failure.value as { message?: string }).message ?? String(failure.value)
  return Cause.pretty(cause)
}

/** From the command line: folders and one command for any change. */
export function fromArgs(args: string[], folders: string[]): Effect.Effect<Setup, UsageError, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const opt = (n: string): string | undefined => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined)
    const isFolder = (f: string): Effect.Effect<boolean> => fs.stat(f).pipe(Effect.map((s) => s.type === 'Directory'), Effect.orElseSucceed(() => false))
    const command = opt('--run')
    const missing = yield* Effect.filter(folders, (f) => Effect.map(isFolder(f), (ok) => !ok))
    if (!folders.length || !command || missing.length) {
      return yield* new UsageError({ detail: missing.length ? `not a folder: ${missing.join(', ')}` : undefined, showUsage: true })
    }
    const stateFile = resolve(opt('--state') ?? join(homedir(), '.freehand', 'watch.json'))
    const alive = opt('--alive')
    if (alive && !(yield* fs.exists(alive).pipe(Effect.orElseSucceed(() => false)))) return yield* new UsageError({ detail: `not a folder: ${alive}`, showUsage: false })
    const quiet = opt('--quiet') ?? '3'
    const exclude = (opt('--exclude') ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean)
    const parts = Layer.mergeAll(folderSource(folders, exclude), commandAction(command), stateLayer(jsonStateStore(stateFile)), alive ? aliveFile(alive) : noHeartbeat)
    return {
      check: check(Number(quiet) * 60000).pipe(Effect.provide(parts), Effect.asVoid),
      everyMs: Number(opt('--every') ?? '30') * 1000,
      // The same watch, spelled out in full paths, with --once: launchd starts it every minute.
      program: [process.execPath, self(), ...folders, '--run', command, '--state', stateFile, '--quiet', quiet,
        ...(exclude.length ? ['--exclude', exclude.join(',')] : []), ...(alive ? ['--alive', resolve(alive)] : []), '--once'],
      describe: folders.join(', '),
    }
  })
}

/**
 * The loop: check, wait `everyMs`, check again, until stopped. `Schedule.spaced` is the wait, written
 * as data. A check that fails is reported and the loop goes on. When the process is told to stop
 * (Ctrl-C, or launchd's SIGTERM), the fiber running this is interrupted: if it is waiting, it stops
 * at once; if a check is running, that is interrupted too, and its scratch folders are removed
 * before the program ends. Nothing is saved for an unfinished check, so it is found again next time.
 */
export function loop<R>(setup: { check: Effect.Effect<void, CheckError, R>; everyMs: number }): Effect.Effect<void, never, R> {
  return setup.check.pipe(
    Effect.catchAllCause((cause) => Console.error(`watch: ${explain(cause)}`)),
    Effect.repeat(Schedule.spaced(Duration.millis(setup.everyMs))),
    Effect.asVoid,
  )
}

/** macOS: write the launch agent and load it. */
const install = (program: string[]): Effect.Effect<void, unknown, Platform> => Effect.gen(function* () {
  if (process.platform !== 'darwin') return yield* new UsageError({ detail: '--install is for macOS; elsewhere, run this with --once from cron.', showUsage: false })
  const fs = yield* FileSystem.FileSystem
  const log = join(homedir(), '.freehand', 'watch.log')
  yield* fs.makeDirectory(dirname(log), { recursive: true })
  yield* fs.makeDirectory(dirname(agentPath()), { recursive: true })
  yield* fs.writeFileString(agentPath(), launchAgent(program, log))
  yield* launchctlQuietly('bootout', `gui/${process.getuid?.()}/${AGENT_LABEL}`)
  yield* run('launchctl', Command.make('launchctl', 'bootstrap', `gui/${process.getuid?.()}`, agentPath()))
  yield* Console.log(`watch: checking every minute in the background (${agentPath()}); log: ${log}. Stop with: freehand watch --uninstall`)
}) as Effect.Effect<void, unknown, Platform>

const uninstall: Effect.Effect<void, unknown, Platform> = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  yield* launchctlQuietly('bootout', `gui/${process.getuid?.()}/${AGENT_LABEL}`)
  yield* fs.remove(agentPath(), { force: true })
  yield* Console.log(`watch: removed ${agentPath()}`)
})

/** The whole command, as one recipe. Failures end here, as a message and an exit code. */
export const main = (args: string[]): Effect.Effect<void, never, Platform> => Effect.gen(function* () {
  const opt = (n: string): string | undefined => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined)
  if (args.includes('--uninstall')) return yield* uninstall
  const folders = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && VALUED.has(args[i - 1]))).map((f) => resolve(f))
  const setup = yield* (!folders.length && !opt('--run')
    ? fromConfig(expand(opt('--config') ?? DEFAULT_CONFIG)).pipe(Effect.mapError((e) => new UsageError({ detail: e.message, showUsage: true })))
    : fromArgs(args, folders))
  if (args.includes('--status')) return yield* Effect.flatMap(setup.status ?? Effect.succeed({ watching: setup.describe }), (s) => Console.log(JSON.stringify(s, null, 2)))
  if (args.includes('--install')) return yield* install(setup.program)
  if (args.includes('--once')) return yield* setup.check
  yield* Console.log(`watch: watching ${setup.describe}, every ${setup.everyMs / 1000} seconds.`)
  yield* loop(setup).pipe(Effect.onInterrupt(() => Console.log('watch: stopped.')))
}).pipe(
  // Every way to fail ends here: a usage problem exits 2, anything else exits 1.
  Effect.catchAll((e) => Effect.suspend(() => {
    const usage = e instanceof UsageError
    process.exitCode = usage ? 2 : 1
    const lines = usage ? [e.detail, ...(e.showUsage === false ? [] : [USAGE])] : [`watch: ${(e as { message: string }).message}`]
    return Effect.forEach(lines.filter((l) => l !== undefined), (l) => Console.error(l))
  })),
)

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  // runMain turns SIGINT and SIGTERM into an interrupt of the program, then waits for it to wind down.
  NodeRuntime.runMain(main(process.argv.slice(2)).pipe(Effect.provide(NodeContext.layer)), { disableErrorReporting: true })
}
