import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MarksStep, RepoSender, type RepoState } from './steps.ts'
import { KeyedStateStore, RETRY_MS } from './watcher.ts'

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

test('a repo is sent once per commit; a failure waits before it is tried again', () => {
  const dir = repo()
  const store = new KeyedStateStore<RepoState>(join(mkdtempSync(join(tmpdir(), 'freehand-state-')), 'watch.json'), 'repos', {})
  let ok = true
  const sent: string[] = []
  const sender = new RepoSender([dir], '/drive', null, store, (r) => { sent.push(r); return ok })
  const t0 = Date.parse('2026-12-04T12:00:00Z')
  assert.deepEqual(sender.check(t0), [dir]) // first look: never sent, so send
  assert.deepEqual(sender.check(t0 + 1000), []) // same commit: nothing
  commit(dir, 'two')
  ok = false
  assert.deepEqual(sender.check(t0 + 2000), [dir]) // moved on, but sending fails
  assert.deepEqual(sender.check(t0 + 3000), []) // too soon to try again
  ok = true
  assert.deepEqual(sender.check(t0 + 2000 + RETRY_MS), [dir])
  assert.equal(sent.length, 3)
  assert.equal(store.load()[dir].failedAt, undefined)
})

test('marks: a .mark without its PDF is skipped, and then: runs with the scratch folder, which is removed after', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'freehand-marks-src-'))
  writeFileSync(join(folder, 'Lonely.pdf.mark'), 'ink')
  const seen = join(mkdtempSync(join(tmpdir(), 'freehand-seen-')), 'env.txt')
  const lines: string[] = []
  const step = new MarksStep(`printf '%s\\n%s' "$FREEHAND_MARKS" "$FREEHAND_CHANGED" > '${seen}'`, (l) => lines.push(l))
  assert.equal(await step.run([{ name: join(folder, 'Lonely.pdf.mark'), modifiedTime: '2026-12-04T12:00:00Z' }]), true)
  assert.match(lines[0], /Lonely\.pdf\.mark has no PDF beside it yet/)
  const [scratch, changed] = readFileSync(seen, 'utf8').split('\n')
  assert.ok(scratch.includes('freehand-marks-'))
  assert.ok(!existsSync(scratch))
  assert.deepEqual(JSON.parse(changed), [join(folder, 'Lonely.pdf.mark')])
})

test('marks: a failing then: leaves the change to be tried again', async () => {
  assert.equal(await new MarksStep('exit 3', () => {}).run([]), false)
})
