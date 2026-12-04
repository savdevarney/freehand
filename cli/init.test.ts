import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse } from 'yaml'
import { configText, findDrives, folderSettings, placedLocally } from './init.ts'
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

test('a repo is sent from here only if its paper.yml says placed_by: local', () => {
  const repo = mkdtempSync(join(tmpdir(), 'freehand-repo-'))
  assert.equal(placedLocally(repo), false)
  writeFileSync(join(repo, 'paper.yml'), 'copies: []\n')
  assert.equal(placedLocally(repo), false)
  writeFileSync(join(repo, 'paper.yml'), 'placed_by: local\ncopies: []\n')
  assert.equal(placedLocally(repo), true)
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
