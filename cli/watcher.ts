/**
 * A watcher on this computer, in parts (src/watch.ts has the rules): what notices changes, what acts
 * on them, where it remembers what it handled, and the heartbeat the freehand script listens for.
 * cli/watch.ts puts them together from a command line or a config; cli/steps.ts has the steps.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import type { DeviceFacts } from '../src/devices/facts.ts'
import { supernoteFacts } from '../src/devices/supernote/files.ts'
import { ALIVE_EVERY_MS, ALIVE_FILE, changedText, nextStep, wantedFile, type Change, type Seen, type WatchStep } from '../src/watch.ts'

// The three parts of a watcher (src/watch.ts), as interfaces, so the decision logic is the same
// whatever notices the changes or acts on them. The ones below are for a folder on disk and a
// shell command; tests and other setups pass their own.

/** Notice: the e-ink device's files, each with when it last changed. */
export interface Source { list(): Change[] }
/**
 * Act: start the reading. Resolves once it has been handled; throws CommandFailed if it could not
 * be, and Stopped if `signal` aborted it. (Every long thing here takes a `signal`: see runProcess.)
 */
export interface Action { run(changed: readonly Change[], signal?: AbortSignal): Promise<void> }
/** Where the watcher remembers what it has handled. */
export interface State { lastSeen: string | null; seen?: Seen; failedAt?: string }
export interface StateStore { load(): State; save(s: State): void }
/** Optional: tells the freehand script that this watcher is on. */
export interface Heartbeat { beat(now: number): void }

// ---------------------------------------------------------------------------------------------
// Failures with names, only the ones a caller or a log line tells apart.

/** A command ran and did not succeed. `reason` is what the log says: "exited 3", "was stopped by SIGKILL". */
export class CommandFailed extends Error {
  readonly command: string
  readonly code: number | null
  readonly signal: string | null
  constructor(command: string, code: number | null, signal: string | null = null, couldNotStart?: string) {
    const reason = couldNotStart ? `could not start (${couldNotStart})` : signal ? `was stopped by ${signal}` : `exited ${code}`
    super(reason)
    this.name = 'CommandFailed'
    this.command = command
    this.code = code
    this.signal = signal
  }
  get reason(): string { return this.message }
}

/** A folder that should be a git repo is not one. */
export class NotARepo extends Error {
  readonly folder: string
  constructor(folder: string) {
    super(`${folder} is not a git repo`)
    this.name = 'NotARepo'
    this.folder = folder
  }
}

/** The watcher was asked to stop (Ctrl-C, SIGTERM), so this work was cut short. Not a failure to retry. */
export class Stopped extends Error {
  /** Which signal asked, if one did; main turns it into the exit code. */
  readonly signalName: 'SIGINT' | 'SIGTERM' | null
  constructor(signalName: 'SIGINT' | 'SIGTERM' | null = null) {
    super(signalName ? `stopped by ${signalName}` : 'stopped')
    this.name = 'Stopped'
    this.signalName = signalName
  }
}

/** Why an AbortSignal aborted, as a Stopped (a bare abort() has some other reason). */
export function stoppedFor(signal: AbortSignal): Stopped {
  return signal.reason instanceof Stopped ? signal.reason : new Stopped()
}

/** How long a command gets to end after being asked to, before it is killed outright. */
const KILL_AFTER_MS = 10_000

/**
 * Runs a program with its output shown as it goes; resolves if it exited 0.
 *
 * The AbortSignal pattern, in the one place it is written out: whoever owns the stop (main) holds
 * the AbortController and passes only its `signal` down. Anything that waits on something else
 * (a child process here, a timer in the watch loop) listens for `abort` and ends that wait, then
 * throws Stopped, so each caller's `finally` can clean up on the way out.
 *
 * The program runs in its own process group so that a stop reaches what it started too (a
 * `then:` is `sh -c`, which often starts others), and so that Ctrl-C at a terminal reaches the
 * watcher alone, which stops everything in order instead of everything dying at once.
 */
export function runProcess(program: string, args: readonly string[], opts: { cwd?: string; env?: NodeJS.ProcessEnv; signal?: AbortSignal; label?: string } = {}): Promise<void> {
  const { signal } = opts
  const label = opts.label ?? [program, ...args].join(' ')
  return new Promise((done, fail) => {
    if (signal?.aborted) return fail(stoppedFor(signal))
    const child = spawn(program, args, { stdio: 'inherit', cwd: opts.cwd, env: opts.env, detached: true })
    const killGroup = (sig: NodeJS.Signals): void => { try { if (child.pid) process.kill(-child.pid, sig) } catch { /* already gone */ } }
    let killTimer: NodeJS.Timeout | undefined
    const onAbort = (): void => {
      killGroup('SIGTERM')
      killTimer = setTimeout(() => killGroup('SIGKILL'), KILL_AFTER_MS)
      killTimer.unref()
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    const end = (error?: Error): void => {
      signal?.removeEventListener('abort', onAbort)
      clearTimeout(killTimer)
      if (error) fail(error); else done()
    }
    child.on('error', (e) => end(new CommandFailed(label, null, null, e.message)))
    child.on('close', (code, sig) => {
      if (signal?.aborted) end(stoppedFor(signal))
      else if (code === 0) end()
      else end(new CommandFailed(label, code, sig))
    })
  })
}

/** After a failed run, wait this long before trying the same changes again. */
export const RETRY_MS = 5 * 60 * 1000

export type CheckResult = WatchStep['kind'] | 'failed' | 'retry-later'

// Fields are declared and assigned by hand: Node runs this file by stripping its types, and
// constructor parameter properties (`private readonly x`) aren't plain type annotations.
export class Watcher {
  private readonly source: Source
  private readonly action: Action
  private readonly store: StateStore
  private readonly quietMs: number
  private readonly heartbeat: Heartbeat | undefined
  private readonly log: (line: string) => void

  constructor(source: Source, action: Action, store: StateStore, quietMs: number, heartbeat?: Heartbeat, log: (line: string) => void = (l) => console.log(l)) {
    this.source = source
    this.action = action
    this.store = store
    this.quietMs = quietMs
    this.heartbeat = heartbeat
    this.log = log
  }

  /** One check, as the freehand script does every minute. */
  async check(now = Date.now(), signal?: AbortSignal): Promise<CheckResult> {
    const stopBeating = keepBeating(this.heartbeat, now)
    try {
      return await this.checkOnce(now, signal)
    } finally {
      stopBeating()
    }
  }

  private async checkOnce(now: number, signal?: AbortSignal): Promise<CheckResult> {
    const state = this.store.load()
    const step = nextStep(state.lastSeen, this.source.list(), now, this.quietMs, state.seen)
    if (step.kind === 'start') {
      this.store.save({ lastSeen: step.lastSeen, seen: step.seen })
      this.log('watch: first check, watching from now.')
    } else if (step.kind === 'wait') {
      this.log(`watch: ${step.changed.length} file(s) changed; waiting for the folder to be quiet.`)
    } else if (step.kind === 'run') {
      if (state.failedAt && now - Date.parse(state.failedAt) < RETRY_MS) return 'retry-later'
      this.log(`watch: ${changedText(step.changed)}`)
      try {
        await this.action.run(step.changed, signal)
      } catch (e) {
        // A stop (or anything unexpected) passes through with nothing saved: only a command that
        // ran and failed is remembered as failed.
        if (!(e instanceof CommandFailed)) throw e
        this.store.save({ lastSeen: state.lastSeen, seen: state.seen, failedAt: new Date(now).toISOString() })
        this.log(`watch: the command failed: ${e.reason}; trying again in ${RETRY_MS / 60000} minutes.`)
        return 'failed'
      }
      this.store.save({ lastSeen: step.newest, seen: step.seen }) // only once it worked, so a failure is retried
    }
    return step.kind
  }
}

/** Folders on disk: the device's own ink files (not subfolders), by full path; `only` picks notebooks or marks. */
export class FolderSource implements Source {
  private readonly folders: readonly string[]
  private readonly exclude: readonly string[]
  private readonly only: 'notebooks' | 'marks' | null
  private readonly device: Pick<DeviceFacts, 'inkFiles' | 'marksOf'>
  constructor(folders: readonly string[], exclude: readonly string[] = [], only: 'notebooks' | 'marks' | null = null, device: Pick<DeviceFacts, 'inkFiles' | 'marksOf'> = supernoteFacts) {
    this.folders = folders
    this.exclude = exclude
    this.only = only
    this.device = device
  }
  list(): Change[] {
    const found: Change[] = []
    for (const folder of this.folders) {
      for (const entry of readdirSync(folder, { withFileTypes: true })) {
        if (!entry.isFile() || !wantedFile(entry.name, this.exclude, this.device)) continue
        if (this.only && (this.device.marksOf(entry.name) !== null) !== (this.only === 'marks')) continue
        const path = join(folder, entry.name)
        found.push({ name: path, modifiedTime: statSync(path).mtime.toISOString() })
      }
    }
    return found
  }
}

/** A shell command, with what changed in its environment. */
export class CommandAction implements Action {
  private readonly command: string
  constructor(command: string) { this.command = command }
  run(changed: readonly Change[], signal?: AbortSignal): Promise<void> {
    return runProcess('/bin/sh', ['-c', this.command], {
      signal,
      label: this.command,
      env: { ...process.env, FREEHAND_CHANGED: JSON.stringify(changed.map((c) => c.name)), FREEHAND_TEXT: changedText(changed) },
    })
  }
}

/** Writes a file whole or not at all: a stop or a crash mid-write never leaves half a state file. */
function writeFileWhole(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, text)
  renameSync(tmp, file)
}

export class JsonStateStore implements StateStore {
  private readonly file: string
  constructor(file: string) { this.file = file }
  load(): State {
    if (!existsSync(this.file)) return { lastSeen: null }
    const saved = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<State> & Record<string, unknown>
    // A config's watcher keeps pages, marks and repos in one file (KeyedStateStore); saving over it
    // here would lose them all, and the pages synced since would never be read.
    if (!('lastSeen' in saved) && ['pages', 'marks', 'repos'].some((k) => k in saved)) {
      throw new Error(`${this.file} is the state of a watch from a config: give --state another file`)
    }
    return { lastSeen: null, ...saved }
  }
  save(s: State): void {
    writeFileWhole(this.file, JSON.stringify(s, null, 2) + '\n')
  }
}

/** One watcher's part of a shared state file, so pages, marks and repos each keep their own. */
export class KeyedStateStore<T> {
  private readonly file: string
  private readonly key: string
  private readonly empty: T
  constructor(file: string, key: string, empty: T) {
    this.file = file
    this.key = key
    this.empty = empty
  }
  private all(): Record<string, unknown> {
    return existsSync(this.file) ? (JSON.parse(readFileSync(this.file, 'utf8')) as Record<string, unknown>) : {}
  }
  load(): T {
    return { ...this.empty, ...((this.all()[this.key] ?? {}) as Partial<T>) }
  }
  save(value: T): void {
    writeFileWhole(this.file, JSON.stringify({ ...this.all(), [this.key]: value }, null, 2) + '\n')
  }
}

/**
 * Beats now, and again every `everyMs` until the returned function is called: a command can run
 * for longer than ALIVE_FOR_MS, and the freehand script must not take over while it does. A beat
 * that fails (the inbox folder gone for a moment) is logged, not thrown: it must never stop the work.
 */
export function keepBeating(heartbeat: Heartbeat | null | undefined, now = Date.now(), everyMs = ALIVE_EVERY_MS,
  log: (line: string) => void = (l) => console.error(l)): () => void {
  if (!heartbeat) return () => {}
  const beat = (at: number): void => { try { heartbeat.beat(at) } catch (e) { log(`watch: could not write the alive file: ${(e as Error).message}`) } }
  beat(now)
  const timer = setInterval(() => beat(Date.now()), everyMs)
  timer.unref()
  return () => clearInterval(timer)
}

/** Writes ALIVE_FILE into the inbox folder, every ALIVE_EVERY_MS at most, so Drive isn't kept busy. */
export class AliveFile implements Heartbeat {
  private readonly inbox: string
  constructor(inbox: string) { this.inbox = inbox }
  beat(now: number): void {
    const file = join(this.inbox, ALIVE_FILE)
    if (existsSync(file) && now - statSync(file).mtimeMs < ALIVE_EVERY_MS) return
    writeFileSync(file, JSON.stringify({ at: new Date(now).toISOString() }) + '\n')
  }
}

