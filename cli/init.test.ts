import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse } from 'yaml'
import { desktopFolder } from '../src/devices/remarkable/fixtures/desktop.ts'
import { configText, findDrives, findRemarkableDesktop, folderSettings, repoNote } from './init.ts'
import { readConfig } from './config.ts'

test('init finds Google Drive for desktop drives', () => {
  const home = mkdtempSync(join(tmpdir(), 'freehand-home-'))
  assert.deepEqual(findDrives(home), [])
  mkdirSync(join(home, 'Library/CloudStorage/GoogleDrive-a@b.c/My Drive'), { recursive: true })
  mkdirSync(join(home, 'Library/CloudStorage/Dropbox'), { recursive: true })
  assert.deepEqual(findDrives(home), [join(home, 'Library/CloudStorage/GoogleDrive-a@b.c/My Drive')])
})

test('the config init writes is one watch can read; the settings need no Drive IDs', () => {
  const drive = mkdtempSync(join(tmpdir(), 'freehand-drive-'))
  mkdirSync(join(drive, 'Supernote/Note'), { recursive: true })
  const repo = mkdtempSync(join(tmpdir(), 'freehand-repo-'))
  const file = join(drive, 'config.yml')
  writeFileSync(file, configText({ drive, device: 'supernote', repos: [repo] }))
  const c = readConfig(file)
  assert.deepEqual([c.notebooks, c.repos], [[join(drive, 'Supernote/Note')], [repo]])
  const s = JSON.parse(folderSettings('supernote'))
  assert.deepEqual([s.proofs.folder, s.copies.folder, s.sent.folder, s.proofs.folderId], ['Supernote/Document/proofs', 'Supernote/Document/study', 'freehand/sent', undefined])
  assert.equal(parse(configText({ drive, device: 'supernote', repos: [] })).repos.length, 0)
})

test('init says which listed repos the watcher will not send, and why', () => {
  const repo = mkdtempSync(join(tmpdir(), 'freehand-repo-'))
  assert.match(repoNote(repo) ?? '', /no paper\.yml yet/)
  writeFileSync(join(repo, 'paper.yml'), 'copies: []\n')
  assert.equal(repoNote(repo), null, 'a paper.yml and no workflow: the watcher sends it')
  mkdirSync(join(repo, '.github/workflows'), { recursive: true })
  writeFileSync(join(repo, '.github/workflows/send-to-paper.yml'), 'jobs:\n  send:\n    uses: savdevarney/freehand/.github/workflows/send-to-paper.yml@v0.7.0\n')
  assert.match(repoNote(repo) ?? '', /GitHub sends it and the watcher leaves it alone/)
  writeFileSync(join(repo, 'paper.yml'), 'placed_by: local\ncopies: []\n')
  assert.equal(repoNote(repo), null, 'an older paper.yml that keeps the workflow off')
})

test('init makes the folders placing needs, which a new device may not have yet', () => {
  const drive = mkdtempSync(join(tmpdir(), 'freehand-drive-'))
  for (const f of ['Supernote/Note', 'Supernote/Document']) mkdirSync(join(drive, f), { recursive: true })
  const config = join(mkdtempSync(join(tmpdir(), 'freehand-config-')), 'config.yml')
  const r = spawnSync(process.execPath, [join(import.meta.dirname, 'init.ts'), '--drive', drive, '--device', 'supernote', '--config', config, '--no-test-page'],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  assert.equal(r.status, 0, r.stderr)
  for (const f of ['Supernote/Document/proofs', 'Supernote/Document/study', 'freehand/sent']) assert.ok(existsSync(join(drive, f)), f)
  assert.equal(readConfig(config).notebooks[0], join(drive, 'Supernote/Note'))
})

test('with several drives, init takes the one the device syncs to, and says so when that does not settle it', () => {
  const home = mkdtempSync(join(tmpdir(), 'freehand-home-'))
  const work = join(home, 'Library/CloudStorage/GoogleDrive-work@x.y/My Drive')
  const mine = join(home, 'Library/CloudStorage/GoogleDrive-me@x.y/My Drive')
  mkdirSync(work, { recursive: true })
  for (const f of ['Supernote/Note', 'Supernote/Document']) mkdirSync(join(mine, f), { recursive: true })
  const run = (config: string) => spawnSync(process.execPath, [join(import.meta.dirname, 'init.ts'), '--config', config, '--no-test-page'],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, HOME: home } })
  const first = run(join(home, 'one.yml'))
  assert.equal(first.status, 0, first.stderr)
  assert.equal((parse(readFileSync(join(home, 'one.yml'), 'utf8')) as { drive: string }).drive, '~/Library/CloudStorage/GoogleDrive-me@x.y/My Drive')
  // Two drives the device could be syncing to, and nobody at a terminal to ask: it names them and stops.
  for (const f of ['Supernote/Note', 'Supernote/Document']) mkdirSync(join(work, f), { recursive: true })
  const second = run(join(home, 'two.yml'))
  assert.equal(second.status, 1)
  assert.match(second.stderr, /more than one drive is synced to this computer, so say which with --drive:\n\s+1\. /)
  assert.ok(!existsSync(join(home, 'two.yml')))
})

test('init stops on an option it does not have', () => {
  const r = spawnSync(process.execPath, [join(import.meta.dirname, 'init.ts'), '--drvie', '/x'], { encoding: 'utf8' })
  assert.equal(r.status, 2)
  assert.match(r.stderr, /there is no --drvie option: did you mean --drive\?/)
})

test("init finds the reMarkable desktop app's folder: the sandboxed one first, then the older one, and only one that has documents in it", () => {
  const home = mkdtempSync(join(tmpdir(), 'freehand-home-'))
  assert.equal(findRemarkableDesktop(home), null)
  const old = join(home, 'Library/Application Support/remarkable/desktop')
  const sandboxed = join(home, 'Library/Containers/com.remarkable.desktop/Data/Library/Application Support/remarkable/desktop')
  mkdirSync(old, { recursive: true })
  mkdirSync(sandboxed, { recursive: true })
  assert.equal(findRemarkableDesktop(home), null, 'folders with nothing in them are not the app\'s copy')
  writeFileSync(join(old, 'a.metadata'), '{}')
  assert.equal(findRemarkableDesktop(home), old)
  writeFileSync(join(sandboxed, 'b.metadata'), '{}')
  assert.equal(findRemarkableDesktop(home), sandboxed, 'the sandboxed app first')
  assert.deepEqual(readdirSync(sandboxed), ['b.metadata'], 'looking writes nothing')
})

test('init for a reMarkable writes a config that reads from the desktop folder, and settings that name the tablet; no drive, no test page', async () => {
  const desktop = await desktopFolder()
  const records = join(mkdtempSync(join(tmpdir(), 'freehand-records-')), 'remarkable')
  const config = join(mkdtempSync(join(tmpdir(), 'freehand-config-')), 'config.yml')
  const r = spawnSync(process.execPath, [join(import.meta.dirname, 'init.ts'), '--device', 'remarkable', '--desktop', desktop, '--drive', records, '--config', config],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  assert.equal(r.status, 0, r.stderr)
  const c = readConfig(config)
  assert.deepEqual([c.drive, c.notebooks, c.marks, c.settings], [records, [desktop], [desktop], join(records, 'freehand/settings.json')])
  const s = JSON.parse(readFileSync(join(records, 'freehand/settings.json'), 'utf8'))
  assert.deepEqual([s.tablet, s.documents.folder, s.proofs.folder, s.copies.folder, s.sent.folder, s.remarkable], ['remarkable', 'Freehand', 'Freehand/proofs', 'Freehand/study', 'freehand/sent', undefined])
  assert.deepEqual(readdirSync(records).sort(), ['freehand'], 'only its own records folder, and nothing for the tablet\'s folders')
  assert.ok(existsSync(join(records, 'freehand/sent')))
  assert.match(r.stdout, /freehand remarkable pair/)
  assert.match(r.stdout, /USB web interface/)
  assert.match(r.stdout, /never writes/)
  assert.doesNotMatch(r.stdout, /test page/i)
})

test('init for a reMarkable with no desktop app says what to install, in a sentence', () => {
  const home = mkdtempSync(join(tmpdir(), 'freehand-home-'))
  const config = join(mkdtempSync(join(tmpdir(), 'freehand-config-')), 'config.yml')
  const r = spawnSync(process.execPath, [join(import.meta.dirname, 'init.ts'), '--device', 'remarkable', '--drive', join(home, 'rec'), '--config', config],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, HOME: home } })
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /desktop app's folder isn't on this computer.*Install reMarkable's desktop app.*--desktop/s)
  assert.ok(!existsSync(config), 'nothing was written')
})
