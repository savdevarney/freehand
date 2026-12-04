/**
 * A watcher on this computer, in parts (src/watch.ts has the rules): what notices changes, what acts
 * on them, where it remembers what it handled, and the heartbeat the freehand script listens for.
 * cli/watch.ts puts them together from a command line or a config; cli/steps.ts has the steps.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { ALIVE_EVERY_MS, ALIVE_FILE, changedText, nextStep, wantedFile, type Change, type WatchStep } from '../src/watch.ts'

// The three parts of a watcher (src/watch.ts), as interfaces, so the decision logic is the same
// whatever notices the changes or acts on them. The ones below are for a folder on disk and a
// shell command; tests and other setups pass their own.

/** Notice: the e-ink device's files, each with when it last changed. */
export interface Source { list(): Change[] }
/** Act: start the reading. Resolves true once it has been handled. */
export interface Action { run(changed: readonly Change[]): Promise<boolean> }
/** Where the watcher remembers what it has handled. */
export interface State { lastSeen: string | null; failedAt?: string }
export interface StateStore { load(): State; save(s: State): void }
/** Optional: tells the freehand script that this watcher is on. */
export interface Heartbeat { beat(now: number): void }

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
  async check(now = Date.now()): Promise<CheckResult> {
    this.heartbeat?.beat(now)
    const state = this.store.load()
    const step = nextStep(state.lastSeen, this.source.list(), now, this.quietMs)
    if (step.kind === 'start') {
      this.store.save({ lastSeen: step.lastSeen })
      this.log('watch: first check, watching from now.')
    } else if (step.kind === 'wait') {
      this.log(`watch: ${step.changed.length} file(s) changed; waiting for the folder to be quiet.`)
    } else if (step.kind === 'run') {
      if (state.failedAt && now - Date.parse(state.failedAt) < RETRY_MS) return 'retry-later'
      this.log(`watch: ${changedText(step.changed)}`)
      if (!(await this.action.run(step.changed))) {
        this.store.save({ lastSeen: state.lastSeen, failedAt: new Date(now).toISOString() })
        this.log(`watch: the command failed; trying again in ${RETRY_MS / 60000} minutes.`)
        return 'failed'
      }
      this.store.save({ lastSeen: step.newest }) // only once it worked, so a failure is retried
    }
    return step.kind
  }
}

/** Folders on disk: their own .note and .mark files (not subfolders), by full path; `only` picks one kind. */
export class FolderSource implements Source {
  private readonly folders: readonly string[]
  private readonly exclude: readonly string[]
  private readonly only: '.note' | '.mark' | null
  constructor(folders: readonly string[], exclude: readonly string[] = [], only: '.note' | '.mark' | null = null) {
    this.folders = folders
    this.exclude = exclude
    this.only = only
  }
  list(): Change[] {
    const found: Change[] = []
    for (const folder of this.folders) {
      for (const entry of readdirSync(folder, { withFileTypes: true })) {
        if (!entry.isFile() || !wantedFile(entry.name, this.exclude)) continue
        if (this.only && !entry.name.toLowerCase().endsWith(this.only)) continue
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
  run(changed: readonly Change[]): Promise<boolean> {
    return new Promise((done) => {
      const child = spawn('/bin/sh', ['-c', this.command], {
        stdio: 'inherit',
        env: { ...process.env, FREEHAND_CHANGED: JSON.stringify(changed.map((c) => c.name)), FREEHAND_TEXT: changedText(changed) },
      })
      child.on('error', () => done(false))
      child.on('exit', (code) => done(code === 0))
    })
  }
}

export class JsonStateStore implements StateStore {
  private readonly file: string
  constructor(file: string) { this.file = file }
  load(): State {
    if (!existsSync(this.file)) return { lastSeen: null }
    return { lastSeen: null, ...(JSON.parse(readFileSync(this.file, 'utf8')) as Partial<State>) }
  }
  save(s: State): void {
    mkdirSync(dirname(this.file), { recursive: true })
    writeFileSync(this.file, JSON.stringify(s, null, 2) + '\n')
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
    mkdirSync(dirname(this.file), { recursive: true })
    writeFileSync(this.file, JSON.stringify({ ...this.all(), [this.key]: value }, null, 2) + '\n')
  }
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

