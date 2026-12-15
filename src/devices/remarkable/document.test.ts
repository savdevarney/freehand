import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isBlank } from '../../ink/raster.ts'
import { folderFiles, listDocuments, marks, memoryFiles, notebook, pdfOf, readDocument, zipFiles } from './document.ts'
import { desktopFolder } from './fixtures/desktop.ts'
import { emptyPage, metadata, sample, zip } from './fixtures/make.ts'
import { PDFDocument } from 'pdf-lib'
import { bytesDocument, readMarks } from '../document.ts'
import { remarkable } from './index.ts'

const json = JSON.stringify
const told = (): { said: string[]; warn: (m: string) => void } => { const said: string[] = []; return { said, warn: (m) => said.push(m) } }

/** A PDF document of three ink pages: the first on PDF page 1, one the writer added, the last on PDF page 5. */
const pdfFiles = (map: 'cPages' | 'redirectionPageMap' = 'cPages') => memoryFiles({
  'pdf1.metadata': metadata('Proof'),
  'pdf1.content': map === 'cPages'
    ? json({ fileType: 'pdf', formatVersion: 2, cPages: { pages: [{ id: 'a', redir: { value: 0 } }, { id: 'b' }, { id: 'c', redir: { value: 4 } }] }, pageCount: 3 })
    : json({ fileType: 'pdf', pages: ['a', 'b', 'c'], redirectionPageMap: [0, -1, 4], pageCount: 3 }),
  'pdf1.pdf': '%PDF-1.4 not really',
  'pdf1/a.rm': sample('Wikipedia_highlighted_p1.rm'),
  'pdf1/b.rm': sample('Normal_A_stroke_2_layers_v3.2.2.rm'),
  'pdf1/c.rm': sample('Color_and_tool_v3.14.4.rm'),
})

for (const map of ['cPages', 'redirectionPageMap'] as const) {
  test(`marks on a PDF, by ${map}: each ink page's PDF page from 1, and a page the writer added is left out with a warning`, () => {
    const { said, warn } = told()
    const found = marks(pdfFiles(map), 'pdf1', { warn })
    assert.deepEqual(found.map((m) => m.page), [1, 5])
    assert.equal(said.length, 1)
    assert.match(said[0], /page 2 of Proof was added on the device.*left out/)
    assert.ok(!isBlank(found[0].picture()))
  })
}

test("a marked page is the size of the PDF page in the ink's own units, so the two line up", () => {
  const sized = marks(pdfFiles(), 'pdf1', { warn: () => {}, pdfPageSize: (n) => (n === 1 ? { width: 600, height: 800 } : undefined) })
  const a = sized[0].picture()
  assert.deepEqual([a.width, a.height], [Math.round(600 / 0.3177), Math.round(800 / 0.3177)])
  const own = marks(pdfFiles(), 'pdf1', { warn: () => {} })
  assert.deepEqual([own[0].picture().width, own[0].picture().height], [Math.round(432 / 0.3177), Math.round(576 / 0.3177)], "Freehand's own 6 x 8 in page when nothing says")
  assert.equal(own[1].picture().width, Math.round(432 / 0.3144), 'a Paper Pro page has its own scale')
})

test('pages without marks are left out, and a notebook is not a PDF', () => {
  const files = memoryFiles({
    'd.metadata': metadata('Two'), 'd.content': json({ fileType: 'pdf', cPages: { pages: [{ id: 'a', redir: { value: 0 } }, { id: 'b', redir: { value: 1 } }] } }),
    'd/b.rm': sample('test-crdt-ordering.rm'), // typed text only
  })
  assert.deepEqual(marks(files, 'd').map((m) => m.page), [])
  assert.throws(() => marks(memoryFiles({ 'n.metadata': metadata('Notes'), 'n.content': json({ fileType: 'notebook' }) }), 'n'), /Notes is a notebook, not a PDF/)
})

test('a PDF with a page list and no map is read in its own order', () => {
  const files = memoryFiles({ 'd.metadata': metadata('X'), 'd.content': json({ fileType: 'pdf', pages: ['a', 'b'] }), 'd/b.rm': sample('Wikipedia_highlighted_p1.rm') })
  assert.deepEqual(marks(files, 'd').map((m) => m.page), [2])
})

const notebookFiles = () => memoryFiles({
  'nb.metadata': metadata('Field notes'),
  'nb.content': json({
    fileType: 'notebook', formatVersion: 2, pageCount: 4,
    cPages: { pages: [{ id: 'p1' }, { id: 'p2' }, { id: 'gone', deleted: { timestamp: '1:1', value: 1 } }, { id: 'p3' }] },
    pageTags: [{ name: 'idea', pageId: 'p1', timestamp: 1 }, { name: 'later', pageId: 'p3', timestamp: 2 }],
  }),
  'nb/p1.rm': sample('Normal_A_stroke_2_layers_v3.2.2.rm'),
  'nb/gone.rm': sample('Normal_A_stroke_2_layers_v3.2.2.rm'),
  // p2 has no file: a blank page
  'nb/p3.rm': sample('Color_and_tool_v3.14.4.rm'),
})

test('a notebook: pages in .content order with their ids, tags, fingerprints, pictures and layers; deleted pages are gone', () => {
  const book = notebook(notebookFiles(), undefined, () => {})
  assert.equal(book.id, 'nb')
  assert.deepEqual(book.pages.map((p) => p.id), ['p1', 'p2', 'p3'])
  assert.deepEqual(book.pages.map((p) => p.keywords), [['idea'], [], ['later']])
  assert.deepEqual(book.pages.map((p) => [p.created, p.titles, p.headings, p.tagged, p.links]), Array(3).fill([undefined, [], [], [], []]))
  assert.equal(new Set(book.pages.map((p) => p.fingerprint())).size, 3)
  assert.ok(book.pages.every((p) => /^[0-9a-f]{16}$/.test(p.fingerprint())))
  assert.ok(!isBlank(book.pages[0].picture()))
  assert.ok(isBlank(book.pages[1].picture()), 'a page with no file is blank')
  assert.deepEqual([book.pages[2].picture().width, book.pages[2].picture().height], [1620, 2160])
  assert.equal(book.pages[0].recognition(), 'A\nv3.2.2', 'typed text')
  const layers = book.pages[0].layers()
  assert.deepEqual(layers.map((l) => [l.name, l.showing]), [['Layer 2', true], ['Layer 1', true]], 'top first')
  assert.ok(layers.every((l) => !isBlank(l.picture())))
})

test('the old page list (pages, with no cPages) gives the same notebook, and with no list at all the files that are there are read', () => {
  const old = memoryFiles({ 'o.metadata': metadata('Old'), 'o.content': json({ fileType: 'notebook', pages: ['x', 'y'] }), 'o/x.rm': sample('Wikipedia_highlighted_p1.rm') })
  assert.deepEqual(notebook(old).pages.map((p) => p.id), ['x', 'y'])
  const bare = memoryFiles({ 'b.metadata': metadata('Bare'), 'b/two.rm': sample('Wikipedia_highlighted_p1.rm'), 'b/one.rm': sample('Wikipedia_highlighted_p1.rm') })
  assert.deepEqual(notebook(bare).pages.map((p) => p.id), ['one', 'two'])
})

test('a page in the version 5 format is said so, and has no picture rather than a blank one', () => {
  const { said, warn } = told()
  const files = memoryFiles({ 'v.metadata': metadata('V5'), 'v.content': json({ pages: ['a', 'b'] }), 'v/a.rm': emptyPage(5), 'v/b.rm': sample('Wikipedia_highlighted_p1.rm') })
  const book = notebook(files, 'v', warn)
  assert.match(said.join(' '), /older than version 6 \(5\)/)
  assert.throws(() => book.pages[0].picture(), /older format, version 5/)
  assert.throws(() => book.pages[0].layers(), /older format/)
  assert.equal(book.pages[0].recognition(), '')
  assert.ok(!isBlank(book.pages[1].picture()))
})

test('documents and folders are listed from their metadata; deleted ones and the mess around them are not', () => {
  const files = memoryFiles({
    'f1.metadata': json({ visibleName: 'Work', type: 'CollectionType', parent: '', lastModified: '1765700000000' }),
    'd1.metadata': metadata('Proof', { parent: 'f1' }), 'd1.content': json({ fileType: 'pdf' }),
    'd2.metadata': metadata('Gone', { deleted: true }),
    'd3.content': json({ fileType: 'notebook' }), // no metadata: not listed
    'stray.txt': 'x',
  })
  const list = listDocuments(files)
  assert.deepEqual(list.map((d) => [d.id, d.name, d.parent, d.folder]), [['d1', 'Proof', 'f1', false], ['f1', 'Work', '', true]])
  assert.equal(list[0].modified, '2025-12-14T08:13:20.000Z')
  assert.equal(readDocument(files).id, 'd1', 'the one document there is')
  assert.throws(() => readDocument(memoryFiles({ 'a.metadata': metadata('A'), 'b.metadata': metadata('B') })), /several documents/)
  assert.throws(() => readDocument(memoryFiles({}), 'zz'), /no document zz/)
  assert.equal(readDocument(files, 'd1').kind, 'pdf')
  assert.throws(() => readDocument(memoryFiles({ 'x.metadata': '{nope', 'x.content': '{}' }), 'x'), /x.metadata is not the JSON/)
})

test('an .rmdoc, a zip of the same files, is read through the Reader the other devices have', () => {
  const book = remarkable.notebook(bytesDocument('Zipped.rmdoc', zip({
    'nb.metadata': metadata('Zipped'), 'nb.content': json({ fileType: 'notebook', cPages: { pages: [{ id: 'p1' }] } }),
    'nb/p1.rm': sample('Wikipedia_highlighted_p1.rm'),
  })), () => {})
  assert.equal(book.id, 'nb')
  assert.ok(!isBlank(book.pages[0].picture()))
  const pdf = zip({
    'pdf1.metadata': metadata('Proof'), 'pdf1.content': json({ fileType: 'pdf', cPages: { pages: [{ id: 'a', redir: { value: 2 } }] } }),
    'pdf1.pdf': '%PDF', 'pdf1/a.rm': sample('Wikipedia_highlighted_p1.rm'),
  }, false)
  assert.deepEqual(remarkable.marks(bytesDocument('Proof.rmdoc', pdf), () => {}).map((m) => m.page), [3])
  assert.equal(new TextDecoder().decode(pdfOf(zipFiles(pdf))), '%PDF')
})

test('a folder on disk laid out the way xochitl lays it out is read the same', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rm-folder-'))
  writeFileSync(join(dir, 'nb.metadata'), metadata('On disk'))
  writeFileSync(join(dir, 'nb.content'), json({ fileType: 'notebook', cPages: { pages: [{ id: 'p1' }] } }))
  mkdirSync(join(dir, 'nb'))
  writeFileSync(join(dir, 'nb', 'p1.rm'), sample('Wikipedia_highlighted_p1.rm'))
  const files = folderFiles(dir)
  assert.equal(notebook(files).pages.length, 1)
  assert.ok(!isBlank(notebook(files).pages[0].picture()))
  assert.equal(files.read('../etc/passwd'), undefined)
})

test("a desktop app's folder is listed by the names the person sees, with their folders; the trash and folders themselves are not documents", async () => {
  const dir = await desktopFolder()
  const list = remarkable.list!(dir)
  assert.deepEqual(list.map((d) => [d.folder, d.name, d.kind, d.ink, d.id]), [
    ['', 'Reading - proof 1', 'pdf', true, 'pdf1'],
    ['', 'Unmarked', 'pdf', false, 'pdf2'],
    ['Work', 'Journal', 'notebook', true, 'nb1'],
  ])
  assert.equal(list[0].changed, '2025-12-14T08:13:20.000Z')
  // The handle reads only its own document's files.
  const doc = list[2].document()
  assert.deepEqual(doc.files().sort(), ['nb1.content', 'nb1.metadata', 'nb1/p1.rm'])
  assert.equal(remarkable.notebook(doc, () => {}).pages.length, 2)
  assert.equal(new TextDecoder().decode(list[0].pdf()!.slice(0, 5)), '%PDF-')
})

test('two documents of one name in one folder are told apart by the start of their id', async () => {
  const dir = await desktopFolder()
  for (const id of ['aaaaaaaa-1', 'bbbbbbbb-2']) {
    writeFileSync(join(dir, `${id}.metadata`), metadata('Notes'))
    writeFileSync(join(dir, `${id}.content`), json({ fileType: 'notebook', cPages: { pages: [] } }))
  }
  assert.deepEqual(remarkable.list!(dir).filter((d) => d.name.startsWith('Notes')).map((d) => d.name), ['Notes (aaaaaaaa)', 'Notes (bbbbbbbb)'])
})

test('a document in a folder that is in the trash is in the trash', async () => {
  const dir = await desktopFolder()
  writeFileSync(join(dir, 'ft.metadata'), metadata('Bin folder', { type: 'CollectionType', parent: 'trash' }))
  writeFileSync(join(dir, 'in.metadata'), metadata('Inside', { parent: 'ft' }))
  writeFileSync(join(dir, 'in.content'), json({ fileType: 'notebook' }))
  assert.equal(remarkable.list!(dir).some((d) => d.name === 'Inside'), false)
})

test("a PDF's marks are measured against the PDF's own page size when the reader is told it", async () => {
  const dir = await desktopFolder()
  const doc = remarkable.list!(dir)[0]
  assert.equal(remarkable.needsPdfSize, true)
  const sized = await readMarks(remarkable, doc.document(), doc.pdf(), () => {})
  assert.deepEqual(sized.map((m) => m.page), [2])
  assert.equal(sized[0].picture().width, Math.round(432 / 0.3177), "the 6 x 8 in PDF the document carries")
  const bigger = await PDFDocument.create()
  bigger.addPage([612, 792])
  bigger.addPage([612, 792])
  const letter = await readMarks(remarkable, doc.document(), await bigger.save(), () => {})
  assert.equal(letter[0].picture().width, Math.round(612 / 0.3177))
})
