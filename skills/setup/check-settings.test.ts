import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkSettings } from './check-settings.ts'

const id = (c: string) => c.repeat(33)
const good = {
  freehand: 1,
  tablet: 'supernote',
  documents: { folder: 'Supernote/Document', folderId: id('a') },
  proofs: { folder: 'Supernote/Document/proofs', folderId: id('b') },
  copies: { folder: 'Supernote/Document/study', folderId: id('c') },
  sent: { folder: 'freehand/sent', folderId: id('d') },
}

test('the example shape passes', () => {
  assert.deepEqual(checkSettings(good), [])
})

test('reading settings are optional, and checked when present', () => {
  assert.deepEqual(checkSettings({ ...good, notebooks: { folder: 'Supernote/Note', folderId: id('e') }, pages: { state: 'freehand/pages', notes: 'notes/' } }), [])
  assert.equal(checkSettings({ ...good, pages: { state: 'freehand/pages' } }).length, 1)
})

test('a missing folder, a placeholder id and a shared folder are each caught', () => {
  const { sent: _sent, ...noSent } = good
  assert.match(checkSettings(noSent)[0], /"sent" is missing/)
  assert.match(checkSettings({ ...good, proofs: { folderId: '<a proofs folder inside it>' } })[0], /proofs.folderId/)
  assert.match(checkSettings({ ...good, copies: { folderId: id('b') } })[0], /same folder/)
})

test('a time zone is optional, and must be one the platform knows', () => {
  assert.deepEqual(checkSettings({ ...good, timeZone: 'Europe/Paris' }), [])
  assert.match(checkSettings({ ...good, timeZone: 'Paris' })[0], /"timeZone" must be a time zone name/)
})

test('not an object, or the wrong format version', () => {
  assert.deepEqual(checkSettings([]), ['settings must be a JSON object'])
  assert.match(checkSettings({ ...good, freehand: 2 })[0], /"freehand" must be 1/)
})

test('the page and your own presets are checked as page words', () => {
  assert.deepEqual(checkSettings({ ...good, page: 'study large left', presets: { recipe: 'article huge', mine: 'recipe left' } }), [])
  assert.match(checkSettings({ ...good, page: 'sudy' })[0], /"page": page: no "sudy"/)
  assert.match(checkSettings({ ...good, page: { preset: 'study' } })[0], /"page" must be page words/)
  assert.match(checkSettings({ ...good, presets: { article: 'study' } })[0], /already a page word/)
  assert.match(checkSettings({ ...good, presets: { 'My Recipe': 'article' } })[0], /one lowercase word/)
  assert.match(checkSettings({ ...good, presets: { recipe: 'artcle' } })[0], /"presets.recipe": page: no "artcle"/)
})

test('the settings freehand init writes pass: a folder is a path, an ID, or both', async () => {
  const { folderSettings } = await import('../../cli/init.ts')
  assert.deepEqual(checkSettings(JSON.parse(folderSettings('supernote'))), [])
  assert.deepEqual(checkSettings({ ...good, proofs: { folderId: id('b') } }), [])
  assert.match(checkSettings({ ...good, proofs: {} }).join('\n'), /"proofs" needs a "folder" \(its path from the top of the drive\), a "folderId", or both/)
  assert.match(checkSettings({ ...good, proofs: { folder: 'x', folderId: 'short' } }).join('\n'), /"proofs.folderId" doesn't look like a Drive folder id/)
})

test("a reMarkable's settings: how it is sent to is optional, and is the cloud or the cable", () => {
  const rm = { freehand: 1, tablet: 'remarkable', documents: { folder: 'Freehand' }, proofs: { folder: 'Freehand/proofs' }, copies: { folder: 'Freehand/study' }, sent: { folder: 'freehand/sent' } }
  assert.deepEqual(checkSettings(rm), [])
  assert.deepEqual(checkSettings({ ...rm, remarkable: { send: 'cloud' } }), [])
  assert.deepEqual(checkSettings({ ...rm, remarkable: { send: 'usb' } }), [])
  assert.deepEqual(checkSettings({ ...rm, remarkable: {} }), [])
  assert.match(checkSettings({ ...rm, remarkable: { send: 'wifi' } })[0], /"remarkable" must be \{ "send": "cloud" \} or \{ "send": "usb" \}/)
  assert.equal(checkSettings({ ...rm, remarkable: 'usb' }).length, 1)
})
