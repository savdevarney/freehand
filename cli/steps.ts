/**
 * What `freehand watch` does for each kind of change, when it runs from a config (cli/config.ts):
 *
 *   pages  notebooks synced: `freehand pages scan` records every page and draws the waiting ones
 *          into a scratch folder, then `then:` runs with FREEHAND_PAGES set to it
 *   marks  marks synced: `freehand marks` draws each marked page into a scratch folder, then `then:`
 *          runs with FREEHAND_MARKS set to it
 *   repos  a repo's commit moved on: `freehand paper --place` sends what's due straight into the
 *          device's folders (only for a paper.yml that says placed_by: local)
 *
 * The scratch folders are deleted once `then:` finishes: the drawn pages are someone's handwriting.
 * Without `then:`, pages and marks are still recorded, to read later with the skills.
 */
import { mkdirSync, mkdtempSync, existsSync, rmSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { changedText, type Change } from '../src/watch.ts'
import { invocation } from './freehand.ts'
import { RETRY_MS, type Action, type KeyedStateStore } from './watcher.ts'

/** Runs one freehand command, its output shown as it goes; true if it exited 0. */
export function freehand(name: string, args: readonly string[], cwd?: string): boolean {
  const [program, argv] = invocation(name, args)
  return spawnSync(program, argv, { stdio: 'inherit', cwd }).status === 0
}

/** Runs a `then:` command with what it needs in its environment; true if it exited 0. */
export function runThen(command: string, env: Record<string, string>): boolean {
  return spawnSync('/bin/sh', ['-c', command], { stdio: 'inherit', env: { ...process.env, ...env } }).status === 0
}

export class PagesStep implements Action {
  private readonly state: string
  private readonly then: string | null
  constructor(state: string, then: string | null) {
    this.state = state
    this.then = then
  }
  async run(changed: readonly Change[]): Promise<boolean> {
    const notes = changed.map((c) => c.name)
    const out = mkdtempSync(join(tmpdir(), 'freehand-pages-'))
    try {
      mkdirSync(this.state, { recursive: true })
      if (!freehand('pages', ['--state', this.state, 'scan', ...notes, '--out', out])) return false
      return !this.then || runThen(this.then, { FREEHAND_PAGES: out, FREEHAND_CHANGED: JSON.stringify(notes), FREEHAND_TEXT: changedText(changed) })
    } finally {
      rmSync(out, { recursive: true, force: true })
    }
  }
}

export class MarksStep implements Action {
  private readonly then: string | null
  private readonly log: (line: string) => void
  constructor(then: string | null, log: (line: string) => void = (l) => console.log(l)) {
    this.then = then
    this.log = log
  }
  async run(changed: readonly Change[]): Promise<boolean> {
    const out = mkdtempSync(join(tmpdir(), 'freehand-marks-'))
    try {
      for (const { name: mark } of changed) {
        const pdf = mark.replace(/\.mark$/i, '')
        if (!existsSync(pdf)) { this.log(`watch: ${basename(mark)} has no PDF beside it yet; skipped`); continue }
        if (!freehand('marks', [pdf, '--mark', mark, '--out', join(out, basename(pdf, '.pdf'))])) return false
      }
      return !this.then || runThen(this.then, { FREEHAND_MARKS: out, FREEHAND_CHANGED: JSON.stringify(changed.map((c) => c.name)), FREEHAND_TEXT: changedText(changed) })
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
  private readonly store: KeyedStateStore<RepoState>
  private readonly send: (repo: string) => boolean
  constructor(repos: readonly string[], drive: string, settings: string | null, store: KeyedStateStore<RepoState>, send?: (repo: string) => boolean) {
    this.repos = repos
    this.placeArgs = ['--place', drive, ...(settings ? ['--settings', settings] : [])]
    this.store = store
    this.send = send ?? ((repo) => freehand('paper', this.placeArgs, repo))
  }
  /** One look at every repo; returns the ones it sent (or tried to). */
  check(now = Date.now()): string[] {
    const state = this.store.load()
    const tried: string[] = []
    for (const repo of this.repos) {
      const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim()
      const was = state[repo]
      if (was?.commit === commit) continue
      if (was?.failedAt && now - Date.parse(was.failedAt) < RETRY_MS) continue
      tried.push(repo)
      state[repo] = this.send(repo) ? { commit } : { commit: was?.commit ?? null, failedAt: new Date(now).toISOString() }
      this.store.save(state)
    }
    return tried
  }
}
