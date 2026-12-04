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
