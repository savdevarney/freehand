import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { encodePng, gray, isBlank, type Gray } from '../../ink/raster.ts'
import { encodeRle, sampleFile } from './fixtures/sample.ts'
import { decodeRle, supernote } from './notebook.ts'

const fixture = (name: string): Uint8Array => readFileSync(join(import.meta.dirname, 'fixtures', name))
const pixels = (picture: Gray): string => createHash('sha256').update(picture.data).digest('hex').slice(0, 16)

/** A page-sized picture with a black rectangle. */
function inked(width: number, height: number, [x0, y0, x1, y1]: number[]): Gray {
  const picture = gray(width, height)
  for (let y = y0; y < y1; y++) picture.data.fill(0, y * width + x0, y * width + x1)
  return picture
}

test('real notebooks read as supernotelib read them: the same fingerprints, the same pictures to the pixel', () => {
  // What supernotelib 0.7.3 gave for each page: [fingerprint, a hash of the picture's pixels, width, height].
  const expected: Record<string, [string, string, number, number][]> = {
    'blank-a6x-3.26.40-two-pages.note': [['2530e2eddd527f4f', 'e1d9db0f93b2fce5', 1404, 1872], ['2530e2eddd527f4f', 'e1d9db0f93b2fce5', 1404, 1872]],
    'test-a5x-20220011-old-pen-ids.note': [['4c59a93a2c8d5100', '6339edc9e3c054e2', 1404, 1872], ['33da60f06e3d6b68', 'af9adb707def638f', 1404, 1872]],
    'line-n5-20260016-ruler-tool.note': [['2b3a826d375bb3be', '6689605e3b6d0996', 1920, 2560], ['00869e1a65fd0fde', 'a9fa7f546071bcd3', 1920, 2560], ['cd3e104c434e2311', '2af9d7cdd117f4bd', 1920, 2560]],
  }
  for (const [name, pages] of Object.entries(expected)) {
    const notebook = supernote.notebook(fixture(name))
    assert.deepEqual(notebook.pages.map((p) => { const g = p.picture(); return [p.fingerprint(), pixels(g), g.width, g.height] }), pages, name)
  }
})

test('a page has its id, the day it was made, its keywords, and whether it is blank', () => {
  const blank = supernote.notebook(fixture('blank-a6x-3.26.40-two-pages.note'))
  assert.equal(blank.pages[0].id, 'P202606030954281020880HEPEbBbZa0T')
  assert.equal(blank.pages[0].created, '2026-06-03')
  assert.ok(blank.pages.every((p) => isBlank(p.picture())))
  const old = supernote.notebook(fixture('test-a5x-20220011-old-pen-ids.note'))
  assert.deepEqual(old.pages.map((p) => [p.id, p.created, p.keywords, p.titles.length]), [[undefined, undefined, ['dummy'], 1], [undefined, undefined, ['Different'], 1]])
  assert.ok(!isBlank(old.pages[0].picture()))
})

test('run lengths: short runs, long runs, runs joined across two pairs, and a held run at the end', () => {
  const run = (bytes: number[], width: number, height: number, x2 = true, white = false): number[] => [...decodeRle(Uint8Array.from(bytes), width, height, x2, white).data]
  assert.deepEqual(run([0x61, 2, 0x62, 0], 4, 1), [0, 0, 0, 255])
  assert.equal(run([0x62, 0xff], 0x4000, 1).length, 0x4000)
  assert.equal(run([0x62, 0xff], 0x400, 1, true, true).length, 0x400, 'a plain white background stores shorter long runs')
  assert.equal(run([0x61, 0x81, 0x61, 3], 260, 1).filter((v) => v === 0).length, 260, '0x81 then the same colour: 1 + 3 + (2 << 7)')
  assert.deepEqual(run([0x61, 0x80, 0x62, 1], 130, 1).slice(126), [0, 0, 255, 255], 'a different colour ends the held run at 128')
  assert.equal(run([0x62, 0x80], 64, 1).length, 64, 'a held run at the end is cut to what is left')
  assert.throws(() => run([0x61, 2], 4, 1), /damaged/)
})

test('colour codes: the older ones, the newer ones, and a code that is its own grey', () => {
  const one = (code: number, x2: boolean): number => decodeRle(Uint8Array.from([code, 0]), 1, 1, x2).data[0]
  assert.deepEqual([0x61, 0x63, 0x64, 0x65, 0x66].map((c) => one(c, false)), [0x00, 0x9d, 0xc9, 0xfe, 0x00])
  assert.deepEqual([0x61, 0x9d, 0xc9, 0x63, 0x64, 0xb7].map((c) => one(c, true)), [0x00, 0x9d, 0xc9, 0x30, 0x50, 0xb7])
  assert.throws(() => one(0xb7, false), /colour/)
})

test('layers are laid over each other in the page\'s order, and a hidden layer is left out', () => {
  const [w, h] = [1404, 1872]
  const layers = [
    { name: 'MAINLAYER', content: encodeRle(inked(w, h, [100, 100, 200, 200])) },
    { name: 'LAYER1', content: encodeRle(inked(w, h, [300, 300, 400, 400])) },
    { name: 'BGLAYER', content: encodeRle(inked(w, h, [0, 1000, w, 1002])) },
  ]
  const info = (hidden: number): string => JSON.stringify([{ layerId: 1, isBackgroundLayer: false, isVisible: hidden !== 1 }, { layerId: 0, isBackgroundLayer: false, isVisible: true }, { layerId: -1, isBackgroundLayer: true, isVisible: true }]).replaceAll(':', '#')
  const at = (picture: Gray, x: number, y: number): number => picture.data[y * w + x]
  const all = supernote.notebook(sampleFile({ pages: [{ layers, order: 'LAYER1,MAINLAYER,BGLAYER', params: { LAYERINFO: info(0), PAGESTYLE: 'style_lined' } }] })).pages[0].picture()
  assert.deepEqual([at(all, 150, 150), at(all, 350, 350), at(all, 700, 1001), at(all, 700, 700)], [0, 0, 0, 255])
  const hidden = supernote.notebook(sampleFile({ pages: [{ layers, order: 'LAYER1,MAINLAYER,BGLAYER', params: { LAYERINFO: info(1), PAGESTYLE: 'style_lined' } }] })).pages[0].picture()
  assert.deepEqual([at(hidden, 150, 150), at(hidden, 350, 350)], [0, 255])
})

test('a page turned on its side is wider than it is tall', () => {
  const page = supernote.notebook(sampleFile({ pages: [{ layers: [{ name: 'MAINLAYER', content: encodeRle(inked(1872, 1404, [1800, 10, 1860, 20])) }], params: { ORIENTATION: '1090', LAYERINFO: JSON.stringify([{ layerId: 0, isVisible: true }]).replaceAll(':', '#') } }] })).pages[0].picture()
  assert.deepEqual([page.width, page.height, page.data[15 * 1872 + 1830]], [1872, 1404, 0])
})

test('a background the writer supplied is a PNG, drawn under the ink', () => {
  const [w, h] = [1404, 1872]
  const template = inked(w, h, [0, 500, w, 503])
  for (let i = 0; i < template.data.length; i++) if (template.data[i]) template.data[i] = 255
  const page = supernote.notebook(sampleFile({ pages: [{
    layers: [{ name: 'MAINLAYER', content: encodeRle(inked(w, h, [10, 10, 20, 20])) }, { name: 'BGLAYER', content: encodePng(template) }],
    params: { PAGESTYLE: 'user_lines', LAYERINFO: JSON.stringify([{ layerId: 0, isVisible: true }, { layerId: -1, isBackgroundLayer: true, isVisible: true }]).replaceAll(':', '#') },
  }] })).pages[0].picture()
  assert.deepEqual([page.data[15 * w + 15], page.data[501 * w + 700], page.data[900 * w + 700]], [0, 0, 255])
})

test('the device\'s handwriting recognition: lines from top to bottom, close lines joined, punctuation tidied', () => {
  const recognition = [{ label: 'world , again', y: 14 }, { label: 'Hello', y: 12 }, { label: 'A new ( paragraph ) .', y: 40 }]
  const file = (header = {}): Uint8Array => sampleFile({ header, pages: [{ layers: [{ name: 'MAINLAYER', content: encodeRle(gray(1404, 1872)) }], recognition }] })
  assert.equal(supernote.notebook(file()).pages[0].recognition(), 'Hello world, again\nA new (paragraph).')
  assert.equal(supernote.notebook(file({ FILE_RECOGN_TYPE: '0' })).pages[0].recognition(), '', 'a notebook without recognition has none')
})

test('marks on a PDF: each stored page says which PDF page it is, and only the layers that hold marks are drawn', () => {
  const [w, h] = [1404, 1872]
  const page = (rect: number[]) => ({ layers: [{ name: 'MAINLAYER', type: 'MARK', content: encodeRle(inked(w, h, rect)) }, { name: 'BGLAYER', type: 'NOTE', content: encodeRle(inked(w, h, [0, 0, w, 50])) }], order: 'MAINLAYER,BGLAYER' })
  const marks = supernote.marks(sampleFile({ pdfPages: [3, 11], pages: [page([10, 100, 20, 110]), page([30, 300, 40, 310])] }))
  assert.deepEqual(marks.map((m) => m.page), [3, 11])
  const ink = marks[1].picture()
  assert.deepEqual([ink.data[305 * w + 35], ink.data[25 * w + 700]], [0, 255], 'the mark is drawn; the page under it is the PDF\'s, not this file\'s')
})

test('a file that is not a Supernote\'s says so; one newer than this knows is read the same way, with a warning', () => {
  assert.throws(() => supernote.notebook(Buffer.from('%PDF-1.7 and then some more bytes to be long enough')), /not a Supernote/)
  assert.throws(() => supernote.notebook(sampleFile({ version: '20190001', pages: [] })), /version this Freehand can't read \(20190001\)/)
  const [w, h] = [1404, 1872]
  const file = sampleFile({ version: '20990001', pages: [{ layers: [{ name: 'MAINLAYER', content: encodeRle(inked(w, h, [10, 10, 20, 20])) }], params: { LAYERINFO: JSON.stringify([{ layerId: 0, isVisible: true }]).replaceAll(':', '#') } }] })
  const warnings: string[] = []
  const notebook = supernote.notebook(file, (m) => warnings.push(m))
  assert.equal(notebook.pages[0].picture().data[15 * w + 15], 0)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /newer Supernote \(file version 20990001\) than this Freehand knows \(20260016\)/)
  const marked: string[] = []
  supernote.marks(sampleFile({ version: '20990001', pdfPages: [], pages: [] }), (m) => marked.push(m))
  assert.equal(marked.length, 1)
  const quiet: string[] = []
  supernote.notebook(sampleFile({ pages: [] }), (m) => quiet.push(m))
  assert.deepEqual(quiet, [])
})

test('a notebook has the device\'s id for it, when the device gives one', () => {
  assert.equal(supernote.notebook(sampleFile({ header: { FILE_ID: 'F20260101abc' }, pages: [] })).id, 'F20260101abc')
  assert.equal(supernote.notebook(sampleFile({ pages: [] })).id, undefined)
  assert.match(supernote.notebook(fixture('blank-a6x-3.26.40-two-pages.note')).id ?? '', /^F\d{14}/)
  assert.equal(supernote.notebook(fixture('test-a5x-20220011-old-pen-ids.note')).id, undefined, 'older files have none')
})

test('headings and keywords say where they are on the page', () => {
  const old = supernote.notebook(fixture('test-a5x-20220011-old-pen-ids.note'))
  // TITLERECT 121,100,341,93 and KEYWORDRECT 935,1024,213,180 in the file: left, top, width, height.
  assert.deepEqual(old.pages[0].headings, [{ level: 1, box: [121, 100, 462, 193] }])
  assert.deepEqual(old.pages[0].tagged, [{ keyword: 'dummy', box: [935, 1024, 1148, 1204] }])
  // The heading's box is where its ink is: there is ink inside it on the page's picture.
  const picture = old.pages[0].ink()
  const [x0, y0, x1, y1] = old.pages[0].headings[0].box
  let dark = 0
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (picture.data[y * picture.width + x] < 128) dark++
  assert.ok(dark > 200, `ink inside the heading's box (${dark} pixels)`)

  const [w, h] = [1404, 1872]
  const made = supernote.notebook(sampleFile({
    pages: [{ layers: [{ name: 'MAINLAYER', content: encodeRle(gray(w, h)) }] }],
    titles: [{ page: 1, rect: '100,900,300,60', level: 2 }, { page: 1, rect: '100,200,300,60' }, { page: 1, rect: '1300,1800,400,400' }],
    keywords: [{ page: 1, text: 'idea', rect: '50,60,70,80' }, { page: 1, text: 'no place' }],
  })).pages[0]
  assert.deepEqual(made.headings, [{ level: 1, box: [100, 200, 400, 260] }, { level: 2, box: [100, 900, 400, 960] }, { level: 1, box: [1300, 1800, 1700, 1872] }], 'from the top down, and kept on the page')
  assert.deepEqual(made.tagged, [{ keyword: 'idea', box: [50, 60, 120, 140] }])
  assert.deepEqual(made.keywords, ['idea', 'no place'], 'every keyword is still listed')
})

test('the ink without the template, and each writing layer by itself', () => {
  const [w, h] = [1404, 1872]
  const layers = [
    { name: 'MAINLAYER', content: encodeRle(inked(w, h, [100, 100, 200, 200])) },
    { name: 'LAYER1', content: encodeRle(inked(w, h, [300, 300, 400, 400])) },
    { name: 'BGLAYER', content: encodeRle(inked(w, h, [0, 1000, w, 1002])) },
  ]
  const info = JSON.stringify([{ layerId: 1, name: 'Sketch', isBackgroundLayer: false, isVisible: false }, { layerId: 0, name: 'Main Layer', isBackgroundLayer: false, isVisible: true }, { layerId: -1, name: 'Background', isBackgroundLayer: true, isVisible: true }]).replaceAll(':', '#')
  const page = supernote.notebook(sampleFile({ pages: [{ layers, order: 'LAYER1,MAINLAYER,BGLAYER', params: { LAYERINFO: info, PAGESTYLE: 'style_lined' } }] })).pages[0]
  const at = (picture: Gray, x: number, y: number): number => picture.data[y * w + x]
  assert.deepEqual([at(page.picture(), 150, 150), at(page.picture(), 700, 1001)], [0, 0], 'the picture has the template')
  assert.deepEqual([at(page.ink(), 150, 150), at(page.ink(), 700, 1001), at(page.ink(), 350, 350)], [0, 255, 255], 'the ink has no template, and no hidden layer')
  const each = page.layers()
  assert.deepEqual(each.map((l) => [l.name, l.showing]), [['Sketch', false], ['Main Layer', true]], 'top first, named as the writer sees them')
  assert.deepEqual([at(each[0].picture(), 350, 350), at(each[0].picture(), 150, 150), at(each[0].picture(), 700, 1001)], [0, 255, 255], 'a layer is drawn alone, hidden or not')
  const plain = supernote.notebook(sampleFile({ pages: [{ layers: [{ name: 'MAINLAYER', content: encodeRle(gray(w, h)) }] }] })).pages[0]
  assert.deepEqual(plain.layers().map((l) => l.name), ['Main layer'])
})

test('links: to a page, to a page of another notebook, to a file and to the web; links that arrive are left out', () => {
  const [w, h] = [1404, 1872]
  const blank = { layers: [{ name: 'MAINLAYER', content: encodeRle(gray(w, h)) }] }
  const notebook = supernote.notebook(sampleFile({
    header: { FILE_ID: 'Fthis' },
    pages: [blank, blank],
    links: [
      { page: 1, type: 0, fileId: 'Fthis', pageId: 'Ptwo', rect: '10,20,30,40' },
      { page: 1, type: 0, fileId: 'Fother', pageId: 'Pelsewhere' },
      { page: 2, type: 4, target: 'https://example.com/a?b=c' },
      { page: 2, type: 1, target: '/storage/emulated/0/Note/Plans.note', fileId: 'Fplans' },
      { page: 2, type: 0, incoming: true, fileId: 'Fother', pageId: 'Pback' },
      { page: 2, type: 9, target: 'something new' },
    ],
  }))
  assert.deepEqual(notebook.pages[0].links, [
    { box: [10, 20, 40, 60], page: 'Ptwo' },
    { box: [10, 20, 40, 60], page: 'Pelsewhere', notebook: 'Fother' },
  ])
  assert.deepEqual(notebook.pages[1].links, [
    { box: [10, 20, 40, 60], url: 'https://example.com/a?b=c' },
    { box: [10, 20, 40, 60], file: '/storage/emulated/0/Note/Plans.note' },
  ])
  assert.deepEqual(supernote.notebook(fixture('line-n5-20260016-ruler-tool.note')).pages.map((p) => p.links), [[], [], []])
})

test('inspect shows how a file is stored and nothing a page says', () => {
  const [w, h] = [1404, 1872]
  const file = sampleFile({
    header: { FILE_ID: 'Fsecretid' },
    pages: [{ layers: [{ name: 'MAINLAYER', content: encodeRle(inked(w, h, [10, 10, 20, 20])) }], params: { PAGEID: 'P20260101secretpage', LAYERINFO: JSON.stringify([{ layerId: 0, name: 'My private layer', isVisible: true }]).replaceAll(':', '#') }, recognition: [{ label: 'a private thought', y: 10 }] }],
    keywords: [{ page: 1, text: 'privatekeyword', rect: '1,2,3,4' }],
    links: [{ page: 1, type: 4, target: 'https://private.example' }],
  })
  const report = supernote.inspect(file) as { version: number; screen: number[]; pages: { layers: { key: string; bytes: number }[]; keywords: number; links: number; readable: unknown; recognition_bytes: number; has_id: boolean }[] }
  assert.equal(report.version, 20230015)
  assert.deepEqual(report.screen, [1404, 1872])
  assert.deepEqual([report.pages[0].keywords, report.pages[0].links, report.pages[0].readable, report.pages[0].has_id], [1, 1, true, true])
  assert.equal(report.pages[0].layers[0].key, 'MAINLAYER')
  assert.ok(report.pages[0].layers[0].bytes > 0 && report.pages[0].recognition_bytes > 0)
  const text = JSON.stringify(report)
  for (const secret of ['Fsecretid', 'secretpage', 'private']) assert.ok(!text.includes(secret), `${secret} is not in the report`)
  // A page that can't be drawn says why, and the rest of the report is still there.
  const broken = supernote.inspect(sampleFile({ pages: [{ layers: [{ name: 'MAINLAYER', content: Uint8Array.from([0x61, 0x05]) }], params: { LAYERINFO: JSON.stringify([{ layerId: 0, isVisible: true }]).replaceAll(':', '#') } }] })) as { pages: { readable: unknown }[] }
  assert.match(String(broken.pages[0].readable), /6 pixels where/)
  const real = JSON.stringify(supernote.inspect(fixture('test-a5x-20220011-old-pen-ids.note')))
  assert.ok(!real.includes('dummy') && !real.includes('Different'), 'a real file\'s keywords are not in its report')
})
