import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MarksStep, RepoSender, type RepoState } from './steps.ts'
import { CommandFailed, JsonStateStore, KeyedStateStore, NotARepo, RETRY_MS, Stopped, Watcher, CommandAction, FolderSource } from './watcher.ts'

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
  const store = new KeyedStateStore<RepoState>(join(mkdtempSync(join(tmpdir(), 'freehand-state-')), 'watch.json'), 'repos', {})
  let ok = true
  const sent: string[] = []
  const sender = new RepoSender([dir], '/drive', null, store, async (r) => { sent.push(r); if (!ok) throw new CommandFailed('freehand paper', 1) }, () => {})
  const t0 = Date.parse('2026-12-04T12:00:00Z')
  assert.deepEqual(await sender.check(t0), [dir]) // first look: never sent, so send
  assert.deepEqual(await sender.check(t0 + 1000), []) // same commit: nothing
  commit(dir, 'two')
  ok = false
  assert.deepEqual(await sender.check(t0 + 2000), [dir]) // moved on, but sending fails
  assert.deepEqual(await sender.check(t0 + 3000), []) // too soon to try again
  ok = true
  assert.deepEqual(await sender.check(t0 + 2000 + RETRY_MS), [dir])
  assert.equal(sent.length, 3)
  assert.equal(store.load()[dir].failedAt, undefined)
})

test('marks: a .mark without its PDF is skipped, and then: runs with the scratch folder, which is removed after', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'freehand-marks-src-'))
  writeFileSync(join(folder, 'Lonely.pdf.mark'), 'ink')
  const seen = join(mkdtempSync(join(tmpdir(), 'freehand-seen-')), 'env.txt')
  const lines: string[] = []
  const step = new MarksStep(`printf '%s\\n%s' "$FREEHAND_MARKS" "$FREEHAND_CHANGED" > '${seen}'`, (l) => lines.push(l))
  await step.run([{ name: join(folder, 'Lonely.pdf.mark'), modifiedTime: '2026-12-04T12:00:00Z' }])
  assert.match(lines[0], /Lonely\.pdf\.mark has no PDF beside it yet/)
  const [scratch, changed] = readFileSync(seen, 'utf8').split('\n')
  assert.ok(scratch.includes('freehand-marks-'))
  assert.ok(!existsSync(scratch))
  assert.deepEqual(JSON.parse(changed), [join(folder, 'Lonely.pdf.mark')])
})

test('marks: a failing then: leaves the change to be tried again', async () => {
  await assert.rejects(new MarksStep('exit 3', () => {}).run([]), (e: unknown) => e instanceof CommandFailed && e.reason === 'exited 3')
})

test('a folder that is not a git repo is a NotARepo, not a crash', async () => {
  const store = new KeyedStateStore<RepoState>(join(mkdtempSync(join(tmpdir(), 'freehand-state-')), 'watch.json'), 'repos', {})
  const plain = mkdtempSync(join(tmpdir(), 'freehand-plain-'))
  await assert.rejects(new RepoSender([plain], '/drive', null, store, async () => {}).check(), NotARepo)
})

test('a failed command is logged with why, and the changes are kept', async () => {
  const notes = mkdtempSync(join(tmpdir(), 'freehand-notes-'))
  writeFileSync(join(notes, 'A.note'), 'x')
  const state = new JsonStateStore(join(mkdtempSync(join(tmpdir(), 'freehand-state-')), 's.json'))
  state.save({ lastSeen: '2000-01-01T00:00:00Z' })
  const lines: string[] = []
  const w = new Watcher(new FolderSource([notes]), new CommandAction('exit 3'), state, 0, undefined, (l) => lines.push(l))
  assert.equal(await w.check(Date.now() + 60_000), 'failed')
  assert.ok(lines.includes('watch: the command failed: exited 3; trying again in 5 minutes.'), lines.join('\n'))
})

test('aborting a check in-process: the command ends, the scratch folder goes, and no state is saved', async () => {
  const work = mkdtempSync(join(tmpdir(), 'freehand-abort-'))
  const [pidFile, scratchFile] = ['pid.txt', 'scratch.txt'].map((f) => join(work, f))
  const pdfless = join(work, 'Doc.pdf.mark')
  writeFileSync(pdfless, 'ink')
  const before = { lastSeen: '2000-01-01T00:00:00Z' }
  const store = new JsonStateStore(join(work, 'state.json'))
  store.save(before)
  const step = new MarksStep(`printf '%s' "$FREEHAND_MARKS" > '${scratchFile}'; echo $$ > '${pidFile}'; sleep 60`, () => {})
  const w = new Watcher(new FolderSource([work], [], '.mark'), step, store, 0, undefined, () => {})
  const stop = new AbortController()
  const checking = w.check(Date.now() + 60_000, stop.signal)
  for (let i = 0; i < 200 && !(existsSync(pidFile) && readFileSync(pidFile, 'utf8').trim()); i++) await new Promise((r) => setTimeout(r, 25))
  const [pid, scratch] = [Number(readFileSync(pidFile, 'utf8')), readFileSync(scratchFile, 'utf8')]
  assert.ok(existsSync(scratch))
  stop.abort(new Stopped('SIGTERM'))
  await assert.rejects(checking, Stopped)
  assert.ok(!existsSync(scratch), 'scratch folder removed')
  assert.throws(() => process.kill(pid, 0), /ESRCH/, 'the command is gone')
  assert.deepEqual(store.load(), before, 'nothing saved, and not marked failed')
  assert.ok(readdirSync(work).every((f) => !f.endsWith('.tmp')))
})

test('an already-aborted signal never starts the command', async () => {
  const stop = new AbortController()
  stop.abort()
  await assert.rejects(new CommandAction('exit 0').run([], stop.signal), Stopped)
})

test("the watcher leaves a repo to its workflow, and runs a repo's own renderer only where the config allows", () => {
  const store = new KeyedStateStore<RepoState>(join(mkdtempSync(join(tmpdir(), 'freehand-state-')), 'watch.json'), 'repos', {})
  const sender = new RepoSender(['/a', '/b'], '/drive', '/drive/settings.json', store, undefined, () => {}, ['/b'])
  assert.deepEqual(sender.argsFor('/a'), ['--place', '/drive', '--settings', '/drive/settings.json', '--unless-workflow', '--no-own-renderers'])
  assert.deepEqual(sender.argsFor('/b'), ['--place', '/drive', '--settings', '/drive/settings.json', '--unless-workflow'])
})
