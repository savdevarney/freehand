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
 * The scratch folders are deleted once `then:` finishes, and also if the watch is stopped halfway:
 * the drawn pages are someone's handwriting. Without `then:`, pages and marks are still recorded,
 * to read later with the skills.
 */
import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import * as Either from 'effect/Either'
import * as Layer from 'effect/Layer'
import * as Scope from 'effect/Scope'
import * as Stream from 'effect/Stream'
import * as Command from '@effect/platform/Command'
import * as CommandExecutor from '@effect/platform/CommandExecutor'
import * as FileSystem from '@effect/platform/FileSystem'
import { basename, join } from 'node:path'
import { changedText, type Change } from '../src/watch.ts'
import { invocation } from './freehand.ts'
import { Action, GitError, RETRY_MS, StepFailed, run, shell, type Platform, type StateError, type Store } from './watcher.ts'

/** Runs one freehand command, its output shown as it goes. */
export function freehand(name: string, args: readonly string[], cwd?: string): Effect.Effect<void, StepFailed, CommandExecutor.CommandExecutor> {
  const [program, argv] = invocation(name, args)
  const command = Command.make(program, ...argv)
  return run(`freehand ${name}`, cwd ? Command.workingDirectory(command, cwd) : command)
}

/** Runs a `then:` command with what it needs in its environment. */
export const runThen = (command: string, env: Record<string, string>): Effect.Effect<void, StepFailed, CommandExecutor.CommandExecutor> => run('then:', shell(command, env))

/**
 * A scratch folder that is gone when the surrounding scope closes: when the work finishes, when it
 * fails, and when the watch is stopped partway. `acquireRelease` pairs "make it" with "remove it",
 * and Effect promises to run the second whatever happens to the first's user.
 */
export function scratch(prefix: string): Effect.Effect<string, StepFailed, FileSystem.FileSystem | Scope.Scope> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    return yield* Effect.acquireRelease(
      fs.makeTempDirectory({ prefix }),
      (dir) => fs.remove(dir, { recursive: true, force: true }).pipe(Effect.orDie),
    )
  }).pipe(Effect.mapError((e) => new StepFailed({ step: 'scratch folder', reason: e.message })))
}

/** An Action layer from a body of work. Each run gets its own scope, closed when the run ends. */
function action(body: (changed: readonly Change[]) => Effect.Effect<void, StepFailed, Platform | Scope.Scope>): Layer.Layer<Action, never, Platform> {
  return Layer.effect(Action, Effect.gen(function* () {
    const platform = yield* Effect.context<Platform>()
    return { run: (changed) => body(changed).pipe(Effect.scoped, Effect.provide(platform)) }
  }))
}

export const pagesStep = (state: string, then: string | null): Layer.Layer<Action, never, Platform> => action((changed) => Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const notes = changed.map((c) => c.name)
  const out = yield* scratch('freehand-pages-')
  yield* fs.makeDirectory(state, { recursive: true }).pipe(Effect.mapError((e) => new StepFailed({ step: 'state folder', reason: e.message })))
  yield* freehand('pages', ['--state', state, 'scan', ...notes, '--out', out])
  if (then) yield* runThen(then, { FREEHAND_PAGES: out, FREEHAND_CHANGED: JSON.stringify(notes), FREEHAND_TEXT: changedText(changed) })
}))

export const marksStep = (then: string | null): Layer.Layer<Action, never, Platform> => action((changed) => Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const out = yield* scratch('freehand-marks-')
  for (const { name: mark } of changed) {
    const pdf = mark.replace(/\.mark$/i, '')
    if (!(yield* fs.exists(pdf).pipe(Effect.orElseSucceed(() => false)))) { yield* Console.log(`watch: ${basename(mark)} has no PDF beside it yet; skipped`); continue }
    yield* freehand('marks', [pdf, '--mark', mark, '--out', join(out, basename(pdf, '.pdf'))])
  }
  if (then) yield* runThen(then, { FREEHAND_MARKS: out, FREEHAND_CHANGED: JSON.stringify(changed.map((c) => c.name)), FREEHAND_TEXT: changedText(changed) })
}))

/** Each repo's last commit sent, and when sending last failed. */
export type RepoState = Record<string, { commit: string | null; failedAt?: string }>

/** The commit a repo has checked out. */
const head = (repo: string): Effect.Effect<string, GitError, CommandExecutor.CommandExecutor> =>
  Effect.scoped(Effect.gen(function* () {
    const proc = yield* Command.start(Command.make('git', 'rev-parse', 'HEAD').pipe(Command.workingDirectory(repo), Command.stderr('inherit')))
    const [out, code] = yield* Effect.all([Stream.mkString(Stream.decodeText(proc.stdout)), proc.exitCode], { concurrency: 2 })
    if (code !== 0) return yield* new GitError({ repo, reason: `exited ${code}` })
    return out.trim()
  })).pipe(Effect.mapError((e) => (e._tag === 'GitError' ? e : new GitError({ repo, reason: e.message }))))

/** Sends a repo's paper.yml on disk whenever its checked-out commit moves on. */
export function repoSender(
  repos: readonly string[],
  drive: string,
  settings: string | null,
  store: Store<RepoState>,
  send?: (repo: string) => Effect.Effect<void, StepFailed, CommandExecutor.CommandExecutor>,
): { check(now: number): Effect.Effect<string[], GitError | StateError, CommandExecutor.CommandExecutor> } {
  const placeArgs = ['--place', drive, ...(settings ? ['--settings', settings] : [])]
  const sendOne = send ?? ((repo: string) => freehand('paper', placeArgs, repo))
  return {
    /** One look at every repo; returns the ones it sent (or tried to). */
    check: (now) => Effect.gen(function* () {
      const state = yield* store.load
      const tried: string[] = []
      for (const repo of repos) {
        const commit = yield* head(repo)
        const was = state[repo]
        if (was?.commit === commit) continue
        if (was?.failedAt && now - Date.parse(was.failedAt) < RETRY_MS) continue
        tried.push(repo)
        state[repo] = Either.isRight(yield* Effect.either(sendOne(repo))) ? { commit } : { commit: was?.commit ?? null, failedAt: new Date(now).toISOString() }
        yield* store.save(state)
      }
      return tried
    }),
  }
}
