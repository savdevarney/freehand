/**
 * A watcher on this computer, in parts (src/watch.ts has the rules): what notices changes, what acts
 * on them, where it remembers what it handled, and the heartbeat the freehand script listens for.
 * cli/watch.ts puts them together from a command line or a config; cli/steps.ts has the steps.
 *
 * Written with Effect (a spike, docs/proposals/effect-watch-spike.md). Three ideas carry it:
 *   - An `Effect<A, E, R>` is a recipe: it gives back an A, may fail with an E, and needs an R.
 *     Nothing runs until something runs the recipe (cli/watch.ts does, once, at the bottom).
 *   - The four parts are services (a `Context.Tag`): the recipe says "I need a Source", and a
 *     Layer says how to build one. Tests build theirs differently.
 *   - Every way this can fail has its own class, in the E slot, so the compiler lists them.
 */
// Effect is imported module by module (effect/Effect, not 'effect'): the 'effect' entry loads every
// module in the library, and that is most of the start-up cost of a short command like --status.
import * as Clock from 'effect/Clock'
import * as Console from 'effect/Console'
import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Either from 'effect/Either'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Command from '@effect/platform/Command'
import * as CommandExecutor from '@effect/platform/CommandExecutor'
import * as FileSystem from '@effect/platform/FileSystem'
import { dirname, join } from 'node:path'
import { ALIVE_EVERY_MS, ALIVE_FILE, changedText, nextStep, wantedFile, type Change, type WatchStep } from '../src/watch.ts'

// ---------------------------------------------------------------------------------------------
// The ways a watch can fail. Each is a class with a `_tag`, so `Effect.catchTag('StepFailed', ...)`
// catches that one and nothing else.

/** A step ran and did not finish: a command exited non-zero, or could not start. */
export class StepFailed extends Data.TaggedError('StepFailed')<{ step: string; reason: string }> {
  get message(): string { return `${this.step} failed: ${this.reason}` }
}
/** git said no (not a repo, not installed). */
export class GitError extends Data.TaggedError('GitError')<{ repo: string; reason: string }> {
  get message(): string { return `git failed in ${this.repo}: ${this.reason}` }
}
/** The file that remembers what was handled could not be read or written. */
export class StateError extends Data.TaggedError('StateError')<{ file: string; reason: string }> {
  get message(): string { return `${this.file}: ${this.reason}` }
}
/** A watched folder could not be listed. */
export class SourceError extends Data.TaggedError('SourceError')<{ folder: string; reason: string }> {
  get message(): string { return `${this.folder}: ${this.reason}` }
}
/** The heartbeat file could not be written. */
export class HeartbeatError extends Data.TaggedError('HeartbeatError')<{ file: string; reason: string }> {
  get message(): string { return `${this.file}: ${this.reason}` }
}

/** What a check can fail with, once a step failing has been handled (a failed step is a result). */
export type CheckError = StateError | SourceError | HeartbeatError

/** What every port method needs from this computer: files, and starting programs. */
export type Platform = FileSystem.FileSystem | CommandExecutor.CommandExecutor

// ---------------------------------------------------------------------------------------------
// The four parts of a watcher (src/watch.ts), as services. The decision logic is the same whatever
// notices the changes or acts on them; the layers below are for a folder on disk and a shell
// command, and tests and other setups provide their own.

/** Where the watcher remembers what it has handled. */
export interface State { lastSeen: string | null; failedAt?: string }
export interface Store<T> { readonly load: Effect.Effect<T, StateError>; save(value: T): Effect.Effect<void, StateError> }

/** Notice: the e-ink device's files, each with when it last changed. */
export class Source extends Context.Tag('freehand/Source')<Source, { readonly list: Effect.Effect<Change[], SourceError> }>() {}
/** Act: start the reading. Succeeds once it has been handled. */
export class Action extends Context.Tag('freehand/Action')<Action, { run(changed: readonly Change[]): Effect.Effect<void, StepFailed> }>() {}
export class StateStore extends Context.Tag('freehand/StateStore')<StateStore, Store<State>>() {}
/** Optional: tells the freehand script that this watcher is on. */
export class Heartbeat extends Context.Tag('freehand/Heartbeat')<Heartbeat, { beat(now: number): Effect.Effect<void, HeartbeatError> }>() {}

/** The heartbeat for a watcher that has none. */
export const noHeartbeat: Layer.Layer<Heartbeat> = Layer.succeed(Heartbeat, { beat: () => Effect.void })

/** After a failed run, wait this long before trying the same changes again. */
export const RETRY = Duration.minutes(5)
export const RETRY_MS = Duration.toMillis(RETRY)

export type CheckResult = WatchStep['kind'] | 'failed' | 'retry-later'

/**
 * One check, as the freehand script does every minute. The failed wait is written into the state
 * file, not kept in memory: `--once` under launchd is a new process each minute, so only the file
 * remembers it.
 */
export function checkAt(now: number, quietMs: number): Effect.Effect<CheckResult, CheckError, Source | Action | StateStore | Heartbeat> {
  return Effect.gen(function* () {
    const source = yield* Source
    const action = yield* Action
    const store = yield* StateStore
    const heartbeat = yield* Heartbeat
    yield* heartbeat.beat(now)
    const state = yield* store.load
    const step = nextStep(state.lastSeen, yield* source.list, now, quietMs)
    if (step.kind === 'start') {
      yield* store.save({ lastSeen: step.lastSeen })
      yield* Console.log('watch: first check, watching from now.')
    } else if (step.kind === 'wait') {
      yield* Console.log(`watch: ${step.changed.length} file(s) changed; waiting for the folder to be quiet.`)
    } else if (step.kind === 'run') {
      if (state.failedAt && now - Date.parse(state.failedAt) < RETRY_MS) return 'retry-later'
      yield* Console.log(`watch: ${changedText(step.changed)}`)
      const ran = yield* Effect.either(action.run(step.changed))
      if (Either.isLeft(ran)) {
        yield* store.save({ lastSeen: state.lastSeen, failedAt: new Date(now).toISOString() })
        yield* Console.log(`watch: ${ran.left.message}; trying again in ${RETRY_MS / 60000} minutes.`)
        return 'failed'
      }
      // Only once it worked, so a failure is retried. If the watch is stopped before this line,
      // nothing is saved and the same changes are found again next time.
      yield* store.save({ lastSeen: step.newest })
    }
    return step.kind
  })
}

/** The same, at the time the clock says (a test clock, in tests). */
export const check = (quietMs: number): Effect.Effect<CheckResult, CheckError, Source | Action | StateStore | Heartbeat> =>
  Effect.flatMap(Clock.currentTimeMillis, (now) => checkAt(now, quietMs))

// ---------------------------------------------------------------------------------------------
// Layers: how to build each service.

/** Folders on disk: their own .note and .mark files (not subfolders), by full path; `only` picks one kind. */
export function folderSource(folders: readonly string[], exclude: readonly string[] = [], only: '.note' | '.mark' | null = null): Layer.Layer<Source, never, FileSystem.FileSystem> {
  return Layer.effect(Source, Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const inFolder = (folder: string): Effect.Effect<Change[], SourceError> => Effect.gen(function* () {
      const found: Change[] = []
      for (const name of yield* fs.readDirectory(folder)) {
        if (!wantedFile(name, exclude)) continue
        if (only && !name.toLowerCase().endsWith(only)) continue
        const path = join(folder, name)
        const info = yield* fs.stat(path)
        if (info.type !== 'File') continue
        found.push({ name: path, modifiedTime: Option.getOrElse(info.mtime, () => new Date(0)).toISOString() })
      }
      return found
    }).pipe(Effect.mapError((e) => new SourceError({ folder, reason: e.message })))
    return { list: Effect.map(Effect.forEach(folders, inFolder), (all) => all.flat()) }
  }))
}

/**
 * Run a program with its output shown as it goes. A non-zero exit, or a program that will not
 * start, is a StepFailed. If the watch is stopped meanwhile, Effect kills the program (and
 * anything it started) before moving on.
 */
export function run(step: string, command: Command.Command): Effect.Effect<void, StepFailed, CommandExecutor.CommandExecutor> {
  return Command.exitCode(command.pipe(Command.stdin('inherit'), Command.stdout('inherit'), Command.stderr('inherit'))).pipe(
    Effect.mapError((e) => new StepFailed({ step, reason: e.message })),
    Effect.flatMap((code) => (code === 0 ? Effect.void : Effect.fail(new StepFailed({ step, reason: `exited ${code}` })))),
  )
}

/** `/bin/sh -c <command>`, with extra environment on top of this one's. */
export const shell = (command: string, env: Record<string, string> = {}): Command.Command => Command.make('/bin/sh', '-c', command).pipe(Command.env(env))

/** A shell command, with what changed in its environment. */
export function commandAction(command: string): Layer.Layer<Action, never, Platform> {
  return Layer.effect(Action, Effect.gen(function* () {
    const platform = yield* Effect.context<Platform>()
    return {
      run: (changed) => run('the command', shell(command, { FREEHAND_CHANGED: JSON.stringify(changed.map((c) => c.name)), FREEHAND_TEXT: changedText(changed) })).pipe(Effect.provide(platform)),
    }
  }))
}

// Two files hold state. Both are plain JSON, written whole.
const readJson = (fs: FileSystem.FileSystem, file: string): Effect.Effect<Record<string, unknown>, StateError> =>
  Effect.gen(function* () {
    if (!(yield* fs.exists(file))) return {}
    const text = yield* fs.readFileString(file)
    // JSON.parse throws; Effect.try turns the throw into a failure in the error channel.
    return yield* Effect.try(() => JSON.parse(text) as Record<string, unknown>)
  }).pipe(Effect.mapError((e) => new StateError({ file, reason: e.message })))

const writeJson = (fs: FileSystem.FileSystem, file: string, value: unknown): Effect.Effect<void, StateError> =>
  Effect.gen(function* () {
    yield* fs.makeDirectory(dirname(file), { recursive: true })
    yield* fs.writeFileString(file, JSON.stringify(value, null, 2) + '\n')
  }).pipe(
    Effect.mapError((e) => new StateError({ file, reason: e.message })),
    Effect.uninterruptible, // a stop never lands halfway through a write
  )

/** The whole file is one watcher's state. */
export function jsonStateStore(file: string): Effect.Effect<Store<State>, never, FileSystem.FileSystem> {
  return Effect.map(FileSystem.FileSystem, (fs) => ({
    load: Effect.map(readJson(fs, file), (all) => ({ lastSeen: null, ...(all as Partial<State>) })),
    save: (s: State) => writeJson(fs, file, s),
  }))
}

/** One watcher's part of a shared state file, so pages, marks and repos each keep their own. */
export function keyedStateStore<T>(file: string, key: string, empty: T): Effect.Effect<Store<T>, never, FileSystem.FileSystem> {
  return Effect.map(FileSystem.FileSystem, (fs) => ({
    load: Effect.map(readJson(fs, file), (all) => ({ ...empty, ...((all[key] ?? {}) as Partial<T>) })),
    save: (value: T) => Effect.flatMap(readJson(fs, file), (all) => writeJson(fs, file, { ...all, [key]: value })),
  }))
}

export const stateLayer = (store: Effect.Effect<Store<State>, never, FileSystem.FileSystem>): Layer.Layer<StateStore, never, FileSystem.FileSystem> => Layer.effect(StateStore, store)

/** Writes ALIVE_FILE into the inbox folder, every ALIVE_EVERY_MS at most, so Drive isn't kept busy. */
export function aliveFile(inbox: string): Layer.Layer<Heartbeat, never, FileSystem.FileSystem> {
  return Layer.effect(Heartbeat, Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const file = join(inbox, ALIVE_FILE)
    return {
      beat: (now: number) => Effect.gen(function* () {
        if (yield* fs.exists(file)) {
          const mtime = Option.getOrElse((yield* fs.stat(file)).mtime, () => new Date(0)).getTime()
          if (now - mtime < ALIVE_EVERY_MS) return
        }
        yield* fs.writeFileString(file, JSON.stringify({ at: new Date(now).toISOString() }) + '\n')
      }).pipe(Effect.mapError((e) => new HeartbeatError({ file, reason: e.message }))),
    }
  }))
}
