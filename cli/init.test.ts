import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse } from 'yaml'
import { configText, findDrives, folderSettings, placedLocally } from './init.ts'
import { readConfigAsync } from './config.ts'

test('init finds Google Drive for desktop drives', () => {
  const home = mkdtempSync(join(tmpdir(), 'freehand-home-'))
  assert.deepEqual(findDrives(home), [])
  mkdirSync(join(home, 'Library/CloudStorage/GoogleDrive-a@b.c/My Drive'), { recursive: true })
  mkdirSync(join(home, 'Library/CloudStorage/Dropbox'), { recursive: true })
  assert.deepEqual(findDrives(home), [join(home, 'Library/CloudStorage/GoogleDrive-a@b.c/My Drive')])
})

test('the config init writes is one watch can read; the settings need no Drive IDs', async () => {
  const drive = mkdtempSync(join(tmpdir(), 'freehand-drive-'))
  mkdirSync(join(drive, 'Supernote/Note'), { recursive: true })
  const repo = mkdtempSync(join(tmpdir(), 'freehand-repo-'))
  const file = join(drive, 'config.yml')
  writeFileSync(file, configText({ drive, device: 'supernote', repos: [repo] }))
  const c = await readConfigAsync(file)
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
