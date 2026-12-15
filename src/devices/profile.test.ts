import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pageLayout, resolvePage } from '../core.ts'
import { wantedFile } from '../watch.ts'
import { fileDocument, folderDocument, marksFiles } from './document.ts'
import { DEVICES, deviceNamed } from './index.ts'
import { encodeRle, sampleFile } from './supernote/fixtures/sample.ts'
import { gray } from '../ink/raster.ts'

test('the Supernote profile holds exactly the facts that were spread over the code before it', () => {
  const d = DEVICES.supernote
  assert.equal(d.name, 'supernote')
  assert.deepEqual(d.folders, { notebooks: 'Supernote/Note', documents: 'Supernote/Document' })
  assert.deepEqual(d.page, { width: 6, height: 8 })
  assert.equal(pageLayout(resolvePage([])).width, 6, 'the page is still laid out for its screen')
  assert.equal(pageLayout(resolvePage([]), { width: 3, height: 4 }).width, 3, 'and for another screen when given one')

  // Which synced files mean new ink: what wantedFile checked.
  for (const name of ['Ideas.note', 'IDEAS.NOTE', 'Plan - proof 1.pdf.mark', 'a.MARK']) assert.equal(d.inkFiles(name), true, name)
  for (const name of ['Plan.pdf', 'notes.txt', 'Ideas.note.bak', 'Ideas_conflict_2026.note', 'Plan.pdf_conflict_1.mark']) assert.equal(d.inkFiles(name), false, name)
  assert.equal(wantedFile('Ideas.note', ['ideas.note']), false, 'a file left out is still left out')
  assert.equal(wantedFile('Ideas.note', []), true)

  // Where a PDF's marks are: one file beside it.
  assert.deepEqual(d.marksFor('Reading.pdf'), ['Reading.pdf.mark'])
  assert.deepEqual(marksFiles(d, '/drive/study/Reading.pdf'), ['/drive/study/Reading.pdf.mark'])
  assert.equal(d.marksOf('Reading.pdf.mark'), 'Reading.pdf')
  assert.equal(d.marksOf('Ideas.note'), null)
})

test('the device is the one settings.json names, and a Supernote without a choice', () => {
  assert.equal(deviceNamed('supernote'), DEVICES.supernote)
  assert.equal(deviceNamed(undefined), DEVICES.supernote)
  assert.equal(deviceNamed('toString'), DEVICES.supernote, 'a name that is only on every object is not a device')
})

test('a Supernote reader takes a document: the one file a notebook is, and the one file its marks are', () => {
  const dir = mkdtempSync(join(tmpdir(), 'freehand-doc-'))
  const bar = gray(1404, 1872)
  bar.data.fill(0, 100 * 1404 + 200, 106 * 1404 + 400)
  writeFileSync(join(dir, 'Reading.pdf.mark'), sampleFile({ pdfPages: [2], pages: [{ layers: [{ name: 'MAINLAYER', type: 'MARK', content: encodeRle(bar) }] }] }))
  const doc = fileDocument(join(dir, 'Reading.pdf.mark'))
  assert.deepEqual([doc.name, doc.files()], ['Reading.pdf.mark', ['Reading.pdf.mark']])
  assert.deepEqual(DEVICES.supernote.reader.marks(doc).map((m) => m.page), [2])
  assert.deepEqual(DEVICES.supernote.reader.marks(folderDocument(dir, ['Reading.pdf.mark'])).map((m) => m.page), [2], 'the same document, listed from its folder')
})

test('the reMarkable profile: a tablet that is sent to directly, whose ink is kept inside its documents', () => {
  const d = DEVICES.remarkable
  assert.equal(deviceNamed('remarkable'), d)
  assert.equal(d.name, 'remarkable')
  assert.equal(d.sends, 'direct')
  assert.equal(DEVICES.supernote.sends, undefined, 'a Supernote is sent to through a synced folder, as it always was')
  assert.deepEqual(d.page, { width: 6, height: 8 }, "3:4, as Freehand's own page is, for a reMarkable 2 and a Paper Pro both")
  assert.equal(pageLayout(resolvePage([]), d.page).width, 6)
  assert.deepEqual(d.folders, { notebooks: '', documents: 'Freehand' })

  // A document's ink: the desktop app rewrites its .metadata, and the PDF's marks are named as a Supernote's are, virtually.
  assert.equal(d.inkFiles('abc.metadata'), true)
  assert.equal(d.inkFiles('abc.pdf'), false)
  assert.deepEqual(d.marksFor('Reading.pdf'), ['Reading.pdf.mark'])
  assert.equal(d.marksOf('Reading.pdf.mark'), 'Reading.pdf')
  assert.equal(d.marksOf('abc.metadata'), null)
  assert.equal(wantedFile('abc.metadata', [], d), true)
  assert.equal(wantedFile('abc.metadata', ['abc.metadata'], d), false)
  assert.deepEqual(marksFiles(d, '/virtual/Reading.pdf'), ['/virtual/Reading.pdf.mark'])
})

test('a reMarkable reader takes a document, whether it is files in a folder or one .rmdoc, and lists a folder', () => {
  const reader = DEVICES.remarkable.reader
  assert.equal(typeof reader.list, 'function', 'it lists its documents: its files are named by id')
  assert.equal(DEVICES.supernote.reader.list, undefined, "a Supernote's documents are its folder's files")
  assert.equal(reader.needsPdfSize, true)
  assert.equal(DEVICES.supernote.reader.needsPdfSize, undefined)
  const doc = folderDocument('/nowhere', ['n.metadata', 'n.content'], 'Empty')
  assert.throws(() => reader.notebook(doc), /ENOENT|no such file/, 'it reads through the document, so an unreadable file is the document\'s own error')
})
