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
 *        repo listed under repos:, sending and reading back both run here.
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
 *   --state     where it remembers the last change handled (default ~/.freehand/watch-run.json; a
 *               config's watch keeps its own in ~/.freehand/watch.json)
 *   --alive     your freehand inbox folder, on disk: while this watcher runs it keeps a small
 *               freehand-watcher.json there, and the freehand script leaves the pages to it
 *   --once      one check, then exit (for cron or launchd); otherwise every --every seconds (30)
 *
 * Stopping: Ctrl-C or SIGTERM stops the whole watcher. A check under way ends its command (and
 * whatever that started), removes its scratch folder, and saves no state, so the same changes are
 * handled on the next start. The exit code is 130 for Ctrl-C and 143 for SIGTERM (128 plus the
 * signal, as a shell reports it); a second Ctrl-C exits at once, whatever is still running.
 *
 * It polls instead of waiting for file-system events: a sync app's events are unreliable (Drive
 * for desktop's streaming mode shows files before their contents arrive), events are lost while a
 * laptop sleeps, and listing a few folders every 30 seconds costs nothing.
 */
import { existsSync, mkdirSync, statSync, writeFileSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { constants, homedir } from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AliveFile, CommandAction, FolderSource, JsonStateStore, KeyedStateStore, Stopped, Watcher, keepBeating, type State } from './watcher.ts'
import { DEFAULT_CONFIG, readConfig } from './config.ts'
import { readArgs, type Args } from '../src/args.ts'
import { notesOf, runCommand } from '../src/command.ts'
import { MarksStep, PagesStep, RepoSender, type RepoState } from './steps.ts'
import { deviceNamed } from '../src/devices/index.ts'
import { expand, tabletIn } from './place.ts'

// ---------------------------------------------------------------------------------------------
// Running in the background on macOS: a launch agent that runs one check a minute.

export const AGENT_LABEL = 'dev.freehand.watch'
const agentPath = (): string => join(homedir(), 'Library', 'LaunchAgents', `${AGENT_LABEL}.plist`)

/**
 * The launch agent: this same command with --once, every minute, logging to ~/.freehand/watch.log.
 * launchd starts programs with a bare PATH (/usr/bin:/bin:...), which would miss whatever a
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

function launchctl(...args: string[]): void {
  try { execFileSync('launchctl', args, { stdio: 'ignore' }) } catch { /* not loaded yet, or already gone */ }
}

// ---------------------------------------------------------------------------------------------

const USAGE = 'usage: freehand watch [--config <file>] [--once | --install | --status] | <folder>... --run "<command>" [--state <file>] [--quiet <minutes>] [--every <seconds>] [--exclude a.note,b.note] [--alive <inbox folder>] [--once | --install] | --uninstall'
const VALUED = ['--run', '--state', '--quiet', '--every', '--exclude', '--alive', '--config']
const FLAGS = ['--once', '--install', '--uninstall', '--status']

/** A watch, put together: one check, how often, and the command line launchd would run. */
interface Setup { check(signal?: AbortSignal): Promise<void>; everyMs: number; program: string[]; describe: string; status?(): unknown }

const self = (): string => fileURLToPath(import.meta.url)

/** From a config: a watcher each for notebooks and marks, and a sender for repos. */
export function fromConfig(file: string, log: (line: string) => void = (l) => console.log(l)): Setup {
  const c = readConfig(file)
  const quietMs = c.quietMinutes * 60000
  const device = deviceNamed(tabletIn(c.settings)) // the settings' `tablet`, a Supernote without one
  const pagesState = new KeyedStateStore<State>(c.state, 'pages', { lastSeen: null })
  const marksState = new KeyedStateStore<State>(c.state, 'marks', { lastSeen: null })
  const watchers: [string, Watcher][] = []
  if (c.notebooks.length) {
    watchers.push(['pages', new Watcher(new FolderSource(c.notebooks, c.exclude, 'notebooks', device), new PagesStep(c.pages.state, c.pages.then),
      pagesState, quietMs, undefined, log)])
  }
  if (c.marks.length) {
    watchers.push(['marks', new Watcher(new FolderSource(c.marks, c.exclude, 'marks', device), new MarksStep(c.marksThen, log, device),
      marksState, quietMs, undefined, log)])
  }
  const repoState = new KeyedStateStore<RepoState>(c.state, 'repos', {})
  const repos = c.repos.length ? new RepoSender(c.repos, c.drive!, c.settings, repoState, undefined, log, c.runRenderers) : null
  const alive = c.alive ? new AliveFile(c.alive) : null
  return {
    // Each part on its own: one failing never holds back the others, and is tried again next time.
    // A stop is the one thing that is not caught here: it ends the check.
    async check(signal) {
      const stopBeating = keepBeating(alive, Date.now(), undefined, log) // for the whole check: a then: can run for a long time
      try {
        for (const [kind, w] of watchers) {
          try { await w.check(Date.now(), signal) } catch (e) { if (e instanceof Stopped) throw e; log(`watch ${kind}: ${(e as Error).message}`) }
        }
        try { for (const r of (await repos?.check(Date.now(), signal)) ?? []) log(`watch: ${r} is at a new commit, and what it had due is above`) } catch (e) { if (e instanceof Stopped) throw e; log(`watch repos: ${(e as Error).message}`) }
      } finally {
        stopBeating()
      }
    },
    everyMs: c.everySeconds * 1000,
    program: [process.execPath, self(), '--config', file, '--once'],
    describe: [c.notebooks.length && `notebooks in ${c.notebooks.join(', ')}`, c.marks.length && `marks in ${c.marks.join(', ')}`,
      c.repos.length && `repos ${c.repos.join(', ')}`].filter(Boolean).join('; '),
    status: () => ({ config: file, ...c, handled: { pages: pagesState.load(), marks: marksState.load(), repos: repoState.load() } }),
  }
}

/** From the command line: folders and one command for any change. */
function fromArgs(opt: Args['opt'], folders: string[]): Setup {
  const command = opt('--run')
  const missing = folders.filter((f) => !existsSync(f) || !statSync(f).isDirectory())
  if (!folders.length || !command || missing.length) {
    if (missing.length) console.error(`not a folder: ${missing.join(', ')}`)
    console.error(USAGE)
    process.exit(2)
  }
  // Not watch.json: a config's watch keeps pages, marks and repos there, in another shape.
  const stateFile = resolve(opt('--state') ?? join(homedir(), '.freehand', 'watch-run.json'))
  const alive = opt('--alive')
  if (alive && !existsSync(alive)) { console.error(`not a folder: ${alive}`); process.exit(2) }
  const quiet = opt('--quiet') ?? '3'
  const every = opt('--every') ?? '30'
  const bad = ([['--quiet', quiet], ['--every', every]] as const).filter(([, v]) => !(Number(v) > 0))
  if (bad.length) {
    console.error(bad.map(([n, v]) => `${n} should be a number above 0, not "${v}"`).join('\n'))
    console.error(USAGE)
    process.exit(2)
  }
  const exclude = (opt('--exclude') ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean)
  const watcher = new Watcher(new FolderSource(folders, exclude), new CommandAction(command), new JsonStateStore(stateFile), Number(quiet) * 60000, alive ? new AliveFile(alive) : undefined)
  return {
    async check(signal) { await watcher.check(Date.now(), signal) },
    everyMs: Number(every) * 1000,
    // The same watch, spelled out in full paths, with --once: launchd starts it every minute.
    program: [process.execPath, self(), ...folders, '--run', command, '--state', stateFile, '--quiet', quiet,
      ...(exclude.length ? ['--exclude', exclude.join(',')] : []), ...(alive ? ['--alive', resolve(alive)] : []), '--once'],
    describe: folders.join(', '),
  }
}

/** Whether launchd still has the agent loaded. */
function loaded(): boolean {
  try { execFileSync('launchctl', ['print', `gui/${process.getuid?.()}/${AGENT_LABEL}`], { stdio: 'ignore' }); return true } catch { return false }
}

async function install(program: string[]): Promise<void> {
  if (process.platform !== 'darwin') { console.error('--install is for macOS; elsewhere, run this with --once from cron.'); process.exit(2) }
  const log = join(homedir(), '.freehand', 'watch.log')
  mkdirSync(dirname(log), { recursive: true })
  mkdirSync(dirname(agentPath()), { recursive: true })
  writeFileSync(agentPath(), launchAgent(program, log))
  // Installing again: bootout returns before the old agent has gone, and loading the new one while
  // it's still going fails ("Bootstrap failed: 5"). So wait for it, and try a few times.
  launchctl('bootout', `gui/${process.getuid?.()}/${AGENT_LABEL}`)
  for (let i = 0; i < 40 && loaded(); i++) await sleep(250)
  for (let attempt = 1; ; attempt++) {
    try {
      execFileSync('launchctl', ['bootstrap', `gui/${process.getuid?.()}`, agentPath()], { stdio: ['ignore', 'ignore', 'pipe'] })
      break
    } catch (e) {
      if (attempt < 5) { await sleep(1000); continue }
      const why = String((e as { stderr?: Buffer }).stderr ?? '').trim() || (e as Error).message
      console.error(`watch: launchd would not load ${agentPath()}: ${why}\nTry again in a moment, or run freehand watch --uninstall first.`)
      process.exit(1)
    }
  }
  console.log(`watch: checking every minute in the background (${agentPath()}); log: ${log}. Stop with: freehand watch --uninstall`)
}

/** Checks, then waits, until `signal` aborts. A stop ends a check and the wait at once. */
export async function watchLoop(setup: Pick<Setup, 'check' | 'everyMs'>, signal: AbortSignal, log: (line: string) => void = (l) => console.error(l)): Promise<void> {
  while (!signal.aborted) {
    try {
      await setup.check(signal)
    } catch (e) {
      if (e instanceof Stopped) break
      log(`watch: ${(e as Error).message}`)
    }
    // With a signal, the timer rejects the moment it aborts, instead of running out its time.
    try { await sleep(setup.everyMs, undefined, { signal }) } catch { break }
  }
}

/** The exit code for a stop: 128 + the signal's number, as a shell reports it (SIGINT 130, SIGTERM 143), so a caller can tell a stop from a failure. */
export function stopCode(signal: AbortSignal): number {
  const name = signal.reason instanceof Stopped ? signal.reason.signalName : null
  return name ? 128 + constants.signals[name] : 0
}

/** A repeat of a signal within this long is the same Ctrl-C, arriving twice (see cli/freehand.ts). */
const SAME_SIGNAL_MS = 300

async function main(): Promise<void> {
  const given = readArgs(process.argv.slice(2), { valued: VALUED, flags: FLAGS })
  if (given.has('--help')) { console.log(notesOf(import.meta.url)); return }
  const opt = given.opt
  if (given.has('--uninstall')) {
    launchctl('bootout', `gui/${process.getuid?.()}/${AGENT_LABEL}`)
    rmSync(agentPath(), { force: true })
    console.log(`watch: removed ${agentPath()}`)
    return
  }
  // One stop for everything: each child process and the wait between checks listen to this signal.
  const stop = new AbortController()
  let stoppedAt = 0
  for (const name of ['SIGINT', 'SIGTERM'] as const) {
    process.on(name, () => {
      if (!stop.signal.aborted) { stoppedAt = Date.now(); stop.abort(new Stopped(name)); return }
      if (Date.now() - stoppedAt > SAME_SIGNAL_MS) process.exit(128 + constants.signals[name]) // asked twice: stop now
    })
  }
  const folders = given.rest.map((f) => resolve(f))
  let setup: Setup
  if (!folders.length && !opt('--run')) {
    try { setup = fromConfig(expand(opt('--config') ?? DEFAULT_CONFIG)) } catch (e) { console.error((e as Error).message); console.error(USAGE); process.exit(2) }
  } else {
    setup = fromArgs(opt, folders)
  }
  if (given.has('--status')) { console.log(JSON.stringify(setup.status?.() ?? { watching: setup.describe }, null, 2)); return }
  if (given.has('--install')) return await install(setup.program)
  if (given.has('--once')) {
    // Once is how launchd runs it: what went wrong goes to the log as a line, as the loop writes it.
    try { await setup.check(stop.signal) } catch (e) {
      if (!(e instanceof Stopped)) { console.error(`watch: ${e instanceof Error ? e.message : String(e)}`); process.exitCode = 1 }
    }
  } else {
    console.log(`watch: watching ${setup.describe}, every ${setup.everyMs / 1000} seconds.`)
    await watchLoop(setup, stop.signal)
  }
  if (stop.signal.aborted) {
    console.log('watch: stopped.')
    process.exit(stopCode(stop.signal))
  }
}

if (import.meta.main) await runCommand('watch', main)
