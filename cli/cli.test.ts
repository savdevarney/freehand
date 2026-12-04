import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AliveFile, CommandAction, FolderSource, JsonStateStore, RETRY_MS, Watcher } from './watcher.ts'
import { launchAgent } from './watch.ts'
import { COMMANDS, invocation } from './freehand.ts'
import { ALIVE_FILE } from '../src/watch.ts'

const CLI = join(import.meta.dirname, 'freehand.ts')
const NOW = Date.now()
const minutesAgo = (m: number): Date => new Date(NOW - m * 60000)

function folder(files: Record<string, number>): string {
  const dir = mkdtempSync(join(tmpdir(), 'freehand-watch-'))
  for (const [name, minutes] of Object.entries(files)) {
    writeFileSync(join(dir, name), 'x')
    utimesSync(join(dir, name), minutesAgo(minutes), minutesAgo(minutes))
  }
  return dir
}

test('every command points at a script that exists', () => {
  for (const [name, c] of Object.entries(COMMANDS)) assert.ok(existsSync(join(import.meta.dirname, '..', c.script)), name)
  assert.equal(invocation('marks', ['a.pdf'])[1].at(-1), 'a.pdf')
  const [uv, uvArgs] = invocation('marks', ['a.pdf'], true)
  assert.deepEqual([uv, uvArgs.slice(0, 3)], ['uv', ['run', '--quiet', '--script']], 'with uv, Python is a detail')
  assert.equal(invocation('marks', ['a.pdf'], false)[0], 'python3')
})

test('freehand lists its commands, runs one with its arguments, and passes its exit code on', () => {
  assert.match(execFileSync(process.execPath, [CLI], { encoding: 'utf8' }), /watch\s+watch the synced folders/)
  const good = mkdtempSync(join(tmpdir(), 'freehand-cli-'))
  const id = (n: number): { folderId: string } => ({ folderId: `1AbCdEfGhIjKlMnOpQrStUvWxYz0${n}` })
  writeFileSync(join(good, 'settings.json'), JSON.stringify({ freehand: 1, tablet: 'supernote', proofs: id(1), copies: id(2), sent: id(3) }))
  const ok = spawnSync(process.execPath, [CLI, 'check-settings', join(good, 'settings.json')], { encoding: 'utf8' })
  assert.equal(ok.status, 0, ok.stdout + ok.stderr)
  writeFileSync(join(good, 'bad.json'), '{"freehand": 1}')
  assert.equal(spawnSync(process.execPath, [CLI, 'check-settings', join(good, 'bad.json')]).status, 1)
  assert.equal(spawnSync(process.execPath, [CLI, 'nope']).status, 2)
})

test('watch: new pages in a quiet folder run the command once, with what changed', async () => {
  const notes = folder({ 'Ideas.note': 10, 'Book.pdf': 10, 'Ideas_CONFLICT_1.note': 10 })
  const work = mkdtempSync(join(tmpdir(), 'freehand-state-'))
  const store = new JsonStateStore(join(work, 'state.json'))
  store.save({ lastSeen: minutesAgo(60).toISOString() })
  const out = join(work, 'ran.json')
  const w = new Watcher(new FolderSource([notes]), new CommandAction(`printf '%s' "$FREEHAND_CHANGED" > '${out}'`), store, 3 * 60000, undefined, () => {})
  assert.equal(await w.check(NOW), 'run')
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')), [join(notes, 'Ideas.note')])
  assert.equal(store.load().lastSeen, minutesAgo(10).toISOString())
  assert.equal(await w.check(NOW), 'none', 'nothing new since')
})

test('watch: a first check starts from now; a folder still syncing waits', async () => {
  const notes = folder({ 'Old.note': 600 })
  const store = new JsonStateStore(join(mkdtempSync(join(tmpdir(), 'freehand-state-')), 'state.json'))
  const w = new Watcher(new FolderSource([notes]), new CommandAction('exit 1'), store, 3 * 60000, undefined, () => {})
  assert.equal(await w.check(NOW), 'start')
  writeFileSync(join(notes, 'New.note'), 'x') // just now
  assert.equal(await w.check(Date.now()), 'wait')
})

test('watch: a failed command keeps the changes, and tries again only after a while', async () => {
  const notes = folder({ 'Ideas.note': 10 })
  const store = new JsonStateStore(join(mkdtempSync(join(tmpdir(), 'freehand-state-')), 'state.json'))
  const since = minutesAgo(60).toISOString()
  store.save({ lastSeen: since })
  const w = new Watcher(new FolderSource([notes]), new CommandAction('exit 3'), store, 3 * 60000, undefined, () => {})
  assert.equal(await w.check(NOW), 'failed')
  assert.equal(store.load().lastSeen, since)
  assert.equal(await w.check(NOW + 60000), 'retry-later')
  assert.equal(await w.check(NOW + RETRY_MS + 1), 'failed', 'tried again')
})

test('watch: the alive file is written for the freehand script, but not on every check', () => {
  const inbox = mkdtempSync(join(tmpdir(), 'freehand-inbox-'))
  const beat = new AliveFile(inbox)
  beat.beat(NOW)
  const first = readFileSync(join(inbox, ALIVE_FILE), 'utf8')
  assert.deepEqual(JSON.parse(first), { at: new Date(NOW).toISOString() })
  beat.beat(NOW + 30000)
  assert.equal(readFileSync(join(inbox, ALIVE_FILE), 'utf8'), first, 'too soon to write again')
})

test('watch: the launch agent runs the same check every minute, with its arguments escaped', () => {
  const plist = launchAgent(['/node', '/freehand/cli/watch.ts', '/a b', '--run', 'x && y'], '/log', '/opt/homebrew/bin:/usr/bin')
  assert.match(plist, /<key>PATH<\/key><string>\/opt\/homebrew\/bin:\/usr\/bin<\/string>/)
  assert.match(plist, /<string>x &amp;&amp; y<\/string>/)
  assert.match(plist, /<key>StartInterval<\/key><integer>60<\/integer>/)
})

test('watch: the command line checks its folders', () => {
  const r = spawnSync(process.execPath, [CLI, 'watch', '/no/such/folder', '--run', 'true'], { encoding: 'utf8' })
  assert.equal(r.status, 2)
  assert.match(r.stderr, /not a folder: \/no\/such\/folder/)
  const notes = folder({})
  const state = join(mkdtempSync(join(tmpdir(), 'freehand-state-')), 's.json')
  mkdirSync(join(notes, 'sub'))
  const once = spawnSync(process.execPath, [CLI, 'watch', notes, '--run', 'true', '--state', state, '--once'], { encoding: 'utf8' })
  assert.equal(once.status, 0, once.stderr)
  assert.match(once.stdout, /first check, watching from now/)
})
