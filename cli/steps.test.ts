import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Console, Effect, Fiber, Layer } from 'effect'
import * as NodeContext from '@effect/platform-node/NodeContext'
import { marksStep, repoSender, type RepoState } from './steps.ts'
import { Action, GitError, RETRY_MS, StepFailed, checkAt, folderSource, jsonStateStore, keyedStateStore, noHeartbeat, stateLayer } from './watcher.ts'

/** Runs an Effect for real, with files and programs from this computer. */
const go = <A, E>(e: Effect.Effect<A, E, NodeContext.NodeContext>): Promise<A> => Effect.runPromise(e.pipe(Effect.provide(NodeContext.layer)))
/** Runs one Action (a layer) with a list of changed files. */
const runAction = (layer: Layer.Layer<Action, never, NodeContext.NodeContext>, changed: { name: string; modifiedTime: string }[]) =>
  Effect.flatMap(Action, (a) => a.run(changed)).pipe(Effect.provide(layer))
const loadState = (file: string) => go(Effect.flatMap(jsonStateStore(file), (st) => st.load))
const saveState = (file: string, state: { lastSeen: string | null }) => go(Effect.flatMap(jsonStateStore(file), (st) => st.save(state)))
const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))
const until = async (ok: () => boolean): Promise<void> => { for (let i = 0; i < 200 && !ok(); i++) await wait(25); assert.ok(ok(), 'it took too long') }

function repo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'freehand-repo-'))
  const git = (...a: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir, encoding: 'utf8' })
  git('init', '-q')
  writeFileSync(join(dir, 'a.md'), 'one')
  git('add', '.'); git('commit', '-qm', 'one')
  return dir
}
const commit = (dir: string, text: string): void => {
  writeFileSync(join(dir, 'a.md'), text)
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', text], { cwd: dir })
}

test('a repo is sent once per commit; a failure waits before it is tried again', async () => {
  const dir = repo()
  const store = await go(keyedStateStore<RepoState>(join(mkdtempSync(join(tmpdir(), 'freehand-state-')), 'watch.json'), 'repos', {}))
  let ok = true
  const sent: string[] = []
  const sender = repoSender([dir], '/drive', null, store, (r) => Effect.suspend(() => { sent.push(r); return ok ? Effect.void : Effect.fail(new StepFailed({ step: 'send', reason: 'no' })) }))
  const t0 = Date.parse('2026-12-04T12:00:00Z')
  const at = (now: number): Promise<string[]> => go(sender.check(now))
  assert.deepEqual(await at(t0), [dir]) // first look: never sent, so send
  assert.deepEqual(await at(t0 + 1000), []) // same commit: nothing
  commit(dir, 'two')
  ok = false
  assert.deepEqual(await at(t0 + 2000), [dir]) // moved on, but sending fails
  assert.deepEqual(await at(t0 + 3000), []) // too soon to try again
  ok = true
  assert.deepEqual(await at(t0 + 2000 + RETRY_MS), [dir])
  assert.equal(sent.length, 3)
  assert.equal((await go(store.load))[dir].failedAt, undefined)
})

test('a folder that is not a git repo is a GitError, not a crash', async () => {
  const store = await go(keyedStateStore<RepoState>(join(mkdtempSync(join(tmpdir(), 'freehand-state-')), 'watch.json'), 'repos', {}))
  const sender = repoSender([mkdtempSync(join(tmpdir(), 'freehand-notrepo-'))], '/drive', null, store, () => Effect.void)
  const error = await go(Effect.flip(sender.check(Date.now())))
  assert.ok(error instanceof GitError)
  assert.equal(error._tag, 'GitError')
})

test('marks: a .mark without its PDF is skipped, and then: runs with the scratch folder, which is removed after', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'freehand-marks-src-'))
  writeFileSync(join(folder, 'Lonely.pdf.mark'), 'ink')
  const seen = join(mkdtempSync(join(tmpdir(), 'freehand-seen-')), 'env.txt')
  const lines: string[] = []
  const capture = { ...Effect.runSync(Console.consoleWith(Effect.succeed)), log: (...a: unknown[]) => Effect.sync(() => { lines.push(a.join(' ')) }) }
  const step = marksStep(`printf '%s\\n%s' "$FREEHAND_MARKS" "$FREEHAND_CHANGED" > '${seen}'`)
  await go(runAction(step, [{ name: join(folder, 'Lonely.pdf.mark'), modifiedTime: '2026-12-04T12:00:00Z' }]).pipe(Effect.withConsole(capture)))
  assert.match(lines[0], /Lonely\.pdf\.mark has no PDF beside it yet/)
  const [scratch, changed] = readFileSync(seen, 'utf8').split('\n')
  assert.ok(scratch.includes('freehand-marks-'))
  assert.ok(!existsSync(scratch))
  assert.deepEqual(JSON.parse(changed), [join(folder, 'Lonely.pdf.mark')])
})

test('marks: a failing then: leaves the change to be tried again', async () => {
  const error = await go(Effect.flip(runAction(marksStep('exit 3'), [])))
  assert.equal(error._tag, 'StepFailed')
  assert.match(error.message, /exited 3/)
})

test('a clean stop: interrupting a check removes its scratch folder, stops its command, and saves nothing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'freehand-stop-'))
  const notes = join(dir, 'marks')
  mkdirSync(notes)
  writeFileSync(join(notes, 'Doc.pdf.mark'), 'ink')
  utimesSync(join(notes, 'Doc.pdf.mark'), new Date(Date.now() - 600000), new Date(Date.now() - 600000))
  const scratchFile = join(dir, 'scratch.txt')
  const pidFile = join(dir, 'pid.txt')
  // The then: says where its scratch folder is, then waits a long time, as a slow agent would.
  const then = `printf '%s' "$FREEHAND_MARKS" > '${scratchFile}'; echo $$ > '${pidFile}'; sleep 60`
  const stateFile = join(dir, 'state.json')
  const before = { lastSeen: new Date(Date.now() - 3600000).toISOString() }
  await saveState(stateFile, before)
  const ports = Layer.mergeAll(folderSource([notes], [], '.mark'), marksStep(then), stateLayer(jsonStateStore(stateFile)), noHeartbeat)

  const running = Effect.runFork(checkAt(Date.now(), 3 * 60000).pipe(Effect.provide(ports), Effect.provide(NodeContext.layer)))
  await until(() => existsSync(pidFile) && readFileSync(pidFile, 'utf8').trim() !== '')
  const scratch = readFileSync(scratchFile, 'utf8')
  const pid = Number(readFileSync(pidFile, 'utf8'))
  assert.ok(existsSync(scratch), 'the scratch folder exists while the check runs')

  await Effect.runPromise(Fiber.interrupt(running)) // what SIGINT and SIGTERM do to the loop
  assert.ok(!existsSync(scratch), 'the scratch folder is gone')
  assert.throws(() => process.kill(pid, 0), /ESRCH/, 'the command was stopped, not left running')
  assert.deepEqual(await loadState(stateFile), before, 'nothing saved: no new lastSeen, no failedAt, so the change is found again')
})
