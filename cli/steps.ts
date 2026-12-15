/**
 * What `freehand watch` does for each kind of change, when it runs from a config (cli/config.ts):
 *
 *   pages  notebooks synced: `freehand pages scan` records every page and draws the waiting ones
 *          into a scratch folder, then `then:` runs with FREEHAND_PAGES set to it
 *   marks  marks synced: `freehand marks` draws each marked page into a scratch folder, then `then:`
 *          runs with FREEHAND_MARKS set to it
 *   repos  a repo's commit moved on: `freehand paper --place` sends what's due straight into the
 *          device's folders (unless the repo has the Send to paper workflow, which sends it)
 *
 * The scratch folders are deleted once `then:` finishes: the drawn pages are someone's handwriting.
 * Without `then:`, pages and marks are still recorded, to read later with the skills.
 */
import { mkdirSync, mkdtempSync, existsSync, rmSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import type { DeviceFacts } from '../src/devices/facts.ts'
import { supernoteFacts } from '../src/devices/supernote/files.ts'
import { changedText, type Change } from '../src/watch.ts'
import { invocation } from './freehand.ts'
import { CommandFailed, NotARepo, RETRY_MS, runProcess, stoppedFor, type Action, type KeyedStateStore } from './watcher.ts'

const execFileAsync = promisify(execFile)

/** Runs one freehand command, its output shown as it goes. Throws CommandFailed, or Stopped if `signal` aborts. */
export function freehand(name: string, args: readonly string[], opts: { cwd?: string; signal?: AbortSignal } = {}): Promise<void> {
  const [program, argv] = invocation(name, args)
  return runProcess(program, argv, { ...opts, label: `freehand ${name}` })
}

/** Runs a `then:` command with what it needs in its environment. Throws as freehand() does. */
export function runThen(command: string, env: Record<string, string>, signal?: AbortSignal): Promise<void> {
  return runProcess('/bin/sh', ['-c', command], { signal, label: command, env: { ...process.env, ...env } })
}

export class PagesStep implements Action {
  private readonly state: string
  private readonly then: string | null
  constructor(state: string, then: string | null) {
    this.state = state
    this.then = then
  }
  async run(changed: readonly Change[], signal?: AbortSignal): Promise<void> {
    const notes = changed.map((c) => c.name)
    const out = mkdtempSync(join(tmpdir(), 'freehand-pages-'))
    try {
      mkdirSync(this.state, { recursive: true })
      await freehand('pages', ['--state', this.state, 'scan', ...notes, '--out', out], { signal })
      if (this.then) await runThen(this.then, { FREEHAND_PAGES: out, FREEHAND_CHANGED: JSON.stringify(notes), FREEHAND_TEXT: changedText(changed) }, signal)
    } finally { // a stop lands here too: the drawn pages are someone's handwriting
      rmSync(out, { recursive: true, force: true })
    }
  }
}

export class MarksStep implements Action {
  private readonly then: string | null
  private readonly log: (line: string) => void
  private readonly device: Pick<DeviceFacts, 'marksOf'>
  constructor(then: string | null, log: (line: string) => void = (l) => console.log(l), device: Pick<DeviceFacts, 'marksOf'> = supernoteFacts) {
    this.then = then
    this.log = log
    this.device = device
  }
  async run(changed: readonly Change[], signal?: AbortSignal): Promise<void> {
    const out = mkdtempSync(join(tmpdir(), 'freehand-marks-'))
    try {
      for (const { name: mark } of changed) {
        const pdf = join(dirname(mark), this.device.marksOf(basename(mark)) ?? basename(mark))
        if (!existsSync(pdf)) { this.log(`watch: ${basename(mark)} has no PDF beside it yet; skipped`); continue }
        await freehand('marks', [pdf, '--mark', mark, '--out', join(out, basename(pdf, '.pdf'))], { signal })
      }
      if (this.then) await runThen(this.then, { FREEHAND_MARKS: out, FREEHAND_CHANGED: JSON.stringify(changed.map((c) => c.name)), FREEHAND_TEXT: changedText(changed) }, signal)
    } finally {
      rmSync(out, { recursive: true, force: true })
    }
  }
}

/** Each repo's last commit sent, and when sending last failed. */
export type RepoState = Record<string, { commit: string | null; failedAt?: string }>

/** Sends a repo's paper.yml on disk whenever its checked-out commit moves on. */
export class RepoSender {
  private readonly repos: readonly string[]
  private readonly placeArgs: readonly string[]
  private readonly runRenderers: readonly string[]
  private readonly store: KeyedStateStore<RepoState>
  private readonly send: (repo: string, signal?: AbortSignal) => Promise<void>
  private readonly log: (line: string) => void
  constructor(repos: readonly string[], drive: string, settings: string | null, store: KeyedStateStore<RepoState>,
    send?: (repo: string, signal?: AbortSignal) => Promise<void>, log: (line: string) => void = (l) => console.log(l), runRenderers: readonly string[] = []) {
    this.repos = repos
    this.runRenderers = runRenderers
    this.placeArgs = ['--place', drive, ...(settings ? ['--settings', settings] : [])]
    this.store = store
    this.send = send ?? ((repo, signal) => freehand('paper', this.argsFor(repo), { cwd: repo, signal }))
    this.log = log
  }
  /**
   * What `freehand paper` is run with for a repo. A repo the workflow sends is left to it. A repo's
   * own renderer is the repo's code, and the watcher runs whatever commit is checked out, so it
   * runs one only for the repos the config allows.
   */
  argsFor(repo: string): string[] {
    return [...this.placeArgs, '--unless-workflow', ...(this.runRenderers.includes(repo) ? [] : ['--no-own-renderers'])]
  }
  /** One look at every repo; returns the ones it sent (or tried to). A stop ends it with Stopped, the repo it was sending not marked as sent. */
  async check(now = Date.now(), signal?: AbortSignal): Promise<string[]> {
    const state = this.store.load()
    const tried: string[] = []
    for (const repo of this.repos) {
      const commit = await headOf(repo, signal)
      const was = state[repo]
      if (was?.commit === commit) continue
      if (was?.failedAt && now - Date.parse(was.failedAt) < RETRY_MS) continue
      tried.push(repo)
      try {
        await this.send(repo, signal)
        state[repo] = { commit }
      } catch (e) {
        if (!(e instanceof CommandFailed)) throw e
        this.log(`watch: sending ${repo} failed: ${e.reason}; trying again in ${RETRY_MS / 60000} minutes.`)
        state[repo] = { commit: was?.commit ?? null, failedAt: new Date(now).toISOString() }
      }
      this.store.save(state)
    }
    return tried
  }
}

async function headOf(repo: string, signal?: AbortSignal): Promise<string> {
  try {
    return (await execFileAsync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8', signal })).stdout.trim()
  } catch (e) {
    if (signal?.aborted) throw stoppedFor(signal)
    throw new NotARepo(repo)
  }
}
