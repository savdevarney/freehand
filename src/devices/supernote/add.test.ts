import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { encodePng, gray, type Gray } from '../../ink/raster.ts'
import { addPages } from './add.ts'
import { add, note } from './cli.ts'
import { encodeRle as sampleRle, sampleFile } from './fixtures/sample.ts'
import { parse } from './format.ts'
import { supernote } from './notebook.ts'
import { storedGrey } from './write.ts'

const fixture = (name: string): Uint8Array => readFileSync(join(import.meta.dirname, 'fixtures', name))
const NOW = new Date(2026, 11, 5, 9, 30, 15, 42)
const fixed = { now: NOW, random: () => 'abcdefABCDEF' }
const pixels = (picture: Gray): string => createHash('sha256').update(picture.data).digest('hex').slice(0, 16)
const footerAt = (file: Uint8Array): number => Buffer.from(file).readUInt32LE(file.length - 4)

/** A page-sized picture with a rectangle of one grey. */
function boxed(width: number, height: number, [x0, y0, x1, y1]: number[], value = 0): Gray {
  const picture = gray(width, height)
  for (let y = y0; y < y1; y++) picture.data.fill(value, y * width + x0, y * width + x1)
  return picture
}

/** A made-up notebook of three pages, each with one mark of its own, and whatever else is asked. */
function three(extra: Parameters<typeof sampleFile>[0] extends infer S ? Partial<S> : never = {}): Uint8Array {
  const page = (y: number) => ({ layers: [{ name: 'MAINLAYER', content: sampleRle(boxed(1404, 1872, [100, y, 200, y + 50])) }], params: { LAYERINFO: 'none', PAGEID: `Pold${y}` } })
  return sampleFile({ header: { FILE_ID: 'Fsample' }, pages: [page(100), page(200), page(300)], ...extra })
}

test('a page added at the end leaves every byte the device wrote where it was', () => {
  const real = fixture('line-n5-20260016-ruler-tool.note')
  const before = supernote.notebook(real).pages.map((p) => pixels(p.picture()))
  const picture = boxed(1920, 2560, [300, 400, 900, 1200], 100)
  const { file, pages, note } = addPages(real, [{ picture }], fixed)
  assert.deepEqual([pages, note], [[4], undefined])
  const keep = footerAt(real)
  assert.ok(Buffer.from(file.subarray(0, keep)).equals(Buffer.from(real.subarray(0, keep))), 'everything before the old list of pages is the same bytes')
  assert.equal(Buffer.from(file.subarray(-8, -4)).toString('latin1'), 'tail')

  const now = supernote.notebook(file)
  assert.equal(now.id, supernote.notebook(real).id, 'the same notebook')
  assert.deepEqual(now.pages.slice(0, 3).map((p) => pixels(p.picture())), before)
  const added = now.pages[3]
  assert.equal(added.picture().data[800 * 1920 + 600], storedGrey(100))
  assert.deepEqual(added.layers().map((l) => l.name), ['Main Layer'], 'the picture is a picture element, on the main layer')
  assert.match(added.id ?? '', /^P20261205093015042001abcdefABCDEF$/)

  // The new page has the template of the page it follows: the same name, the same picture where
  // it already was, and a background record that is the device's own bytes again.
  const [old, made] = [parse(real).pages[2], parse(file).pages[3]]
  const background = (p: typeof old) => p.layers.find((l) => l.params.LAYERNAME === 'BGLAYER')
  assert.deepEqual([made.params.PAGESTYLE, made.params.PAGESTYLEMD5], [old.params.PAGESTYLE, old.params.PAGESTYLEMD5])
  assert.deepEqual(background(made)?.params, background(old)?.params)
  assert.notEqual(made.params.BGLAYER, old.params.BGLAYER, 'a record of its own, not the other page\'s')

  // The list of pages is the device's, with one more page and nothing else.
  const [was, is] = [parse(real).footer, parse(file).footer]
  assert.deepEqual(Object.keys(is).filter((k) => k !== 'PAGE4'), Object.keys(was))
  for (const key of Object.keys(was)) assert.equal(is[key], was[key], key)

  // Asked for as the template, the picture takes the place of the notebook's own, and is stored as one more.
  const swapped = parse(addPages(real, [{ picture, where: 'template' }], fixed).file)
  assert.match(String(swapped.pages[3].params.PAGESTYLE), /^style_freehand_[0-9a-f]{12}$/)
  assert.deepEqual(Object.keys(swapped.footer).filter((k) => !/^STYLE_style_freehand_|^PAGE4$/.test(k)), Object.keys(was))
})

test('pages added after a page: the ones behind move up, and their headings, keywords and links go with them', () => {
  const notebook = three({
    keywords: [{ page: 1, text: 'first', rect: '1,2,3,4' }, { page: 3, text: 'third', rect: '5,6,7,8' }],
    titles: [{ page: 2, rect: '100,200,300,60' }, { page: 3, rect: '100,300,300,60', level: 2 }],
    links: [{ page: 2, type: 0, pageId: 'Pold300' }, { page: 3, type: 4, target: 'https://example.com' }],
  })
  const before = supernote.notebook(notebook)
  const picture = boxed(1404, 1872, [500, 500, 600, 600])
  const { file, pages, note } = addPages(notebook, [{ picture, where: 'ink' }, {}], { ...fixed, after: 1 })
  assert.deepEqual([pages, note], [[2, 3], undefined])
  const now = supernote.notebook(file)
  assert.deepEqual(now.pages.map((p) => p.id), ['Pold100', 'P20261205093015042001abcdefABCDEF', 'P20261205093015042002abcdefABCDEF', 'Pold200', 'Pold300'])
  for (const [from, to] of [[0, 0], [1, 3], [2, 4]]) {
    const [a, b] = [before.pages[from], now.pages[to]]
    assert.equal(pixels(b.picture()), pixels(a.picture()), `page ${from + 1} is page ${to + 1}`)
    assert.deepEqual([b.keywords, b.headings, b.tagged, b.links], [a.keywords, a.headings, a.tagged, a.links], `what page ${from + 1} had`)
  }
  assert.deepEqual([now.pages[0].keywords, now.pages[4].keywords, now.pages[3].headings.length, now.pages[4].headings.length], [['first'], ['third'], 1, 1])
  assert.deepEqual([now.pages[1].keywords, now.pages[1].headings, now.pages[2].links], [[], [], []], 'a new page has none')
  assert.equal(now.pages[1].ink().data[550 * 1404 + 550], 0)
  // Filed under the new page numbers, in the footer and in the keyword's own record.
  const keys = Object.keys(parse(file).footer)
  assert.deepEqual(keys.filter((k) => /^(KEYWORD|TITLE|LINK)/.test(k)), ['KEYWORD_00010000', 'KEYWORD_00050001', 'TITLE_00040000', 'TITLE_00050001', 'LINKO_00040000', 'LINKO_00050001'])
  assert.deepEqual(parse(file).keywords.map((k) => k.page), [0, 4])
  // The old bytes are still there, untouched, under the new list.
  const keep = footerAt(notebook)
  assert.ok(Buffer.from(file.subarray(0, keep)).equals(Buffer.from(notebook.subarray(0, keep))))

  const first = supernote.notebook(addPages(notebook, [{}], { ...fixed, after: 0 }).file)
  assert.deepEqual(first.pages.map((p) => p.id?.slice(0, 4)), ['P202', 'Pold', 'Pold', 'Pold'], '--after 0 puts it first')
  const again = addPages(file, [{}], { ...fixed, after: 5 })
  assert.equal(supernote.notebook(again.file).pages.length, 6, 'a notebook that was added to can be added to again')
})

test('a notebook that lists something unknown gets its pages at the end, and says why', () => {
  // Build one whose footer has a key of a kind this has never seen, by adding to a real footer.
  const real = fixture('blank-a6x-3.26.40-two-pages.note')
  const at = footerAt(real)
  const length = Buffer.from(real).readUInt32LE(at)
  const footer = Buffer.concat([real.subarray(at + 4, at + 4 + length), Buffer.from('<STICKER_00020001:24>')])
  const head = Buffer.alloc(4)
  head.writeUInt32LE(footer.length)
  const odd = Buffer.concat([real.subarray(0, at), head, footer, real.subarray(at + 4 + length)])
  const { pages, note, file } = addPages(odd, [{}], { ...fixed, after: 1 })
  assert.deepEqual(pages, [3])
  assert.match(note ?? '', /added at the end, not after page 1: .*STICKER_00020001/)
  assert.equal(parse(file).footer.STICKER_00020001, '24', 'and what it didn\'t know is kept as it was')
  assert.equal(addPages(odd, [{}], fixed).note, undefined, 'at the end there is nothing to renumber')
})

test('a blank page uses the white template the notebook already has', () => {
  const real = fixture('blank-a6x-3.26.40-two-pages.note')
  const { file } = addPages(real, [{}], fixed)
  assert.deepEqual(Object.keys(parse(file).footer).filter((k) => k.startsWith('STYLE_')), ['STYLE_style_white'])
  assert.equal(parse(file).footer.STYLE_style_white, parse(real).footer.STYLE_style_white)
  assert.ok(supernote.notebook(file).pages[2].picture().data.every((v) => v === 255))
})

test('what can\'t be added to says so, and nothing is made', () => {
  const real = fixture('blank-a6x-3.26.40-two-pages.note')
  assert.throws(() => addPages(real, [], fixed), /at least one page/)
  assert.throws(() => addPages(real, [{}], { ...fixed, after: 3 }), /no page 3 to add after: the notebook has 2 pages/)
  assert.throws(() => addPages(real, [{}], { ...fixed, after: 1.5 }), /no page 1.5/)
  assert.throws(() => addPages(real, [{ picture: gray(100, 100) }], fixed), /page 1's picture is 100 x 100, and the notebook's screen is 1404 x 1872/)
  assert.throws(() => addPages(fixture('test-a5x-20220011-old-pen-ids.note'), [{}], fixed), /older format \(20220011\) than this can add to/)
  assert.throws(() => addPages(Buffer.from('not a notebook at all, just some words'), [{}], fixed), /not a Supernote notebook/)
  const mark = Buffer.from(sampleFile({ pdfPages: [1], pages: [{ layers: [] }] }))
  mark.write('mark', 0, 'latin1')
  assert.throws(() => addPages(mark, [{}], fixed), /only be added to a \.note/)
  // Something after the list of pages that isn't the word the device ends with.
  const odd = Buffer.concat([real.subarray(0, -8), Buffer.from('else'), real.subarray(-4)])
  assert.throws(() => addPages(odd, [{}], fixed), /laid out in a way this doesn't know, so nothing was added/)
})

test('freehand supernote add: the notebook is changed where it is, after a copy of it is kept', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'freehand-add-test-'))
  const [image, notebook, backups] = [join(folder, 'shot.png'), join(folder, 'My notes.note'), join(folder, 'kept')]
  writeFileSync(image, encodePng(gray(300, 300, 0)))
  const real = fixture('blank-a6x-3.26.40-two-pages.note')
  writeFileSync(notebook, real)

  // --out leaves the notebook alone.
  const copy = join(folder, 'copy.note')
  const tried = await add([image, '--to', notebook, '--after', '1', '--out', copy], NOW)
  assert.deepEqual(tried, { notebook: copy, added: [{ image, page: 2, as: 'layer', place: 'top' }], pages: 3 })
  assert.ok(readFileSync(notebook).equals(Buffer.from(real)))
  assert.equal(supernote.notebook(readFileSync(copy)).pages[1].picture().data[200 * 1404 + 702], 0)

  // --place is --at's old name, and still works.
  const report = await add([image, image, '--to', notebook, '--backups', backups, '--as', 'ink', '--place', 'middle'], NOW)
  const backup = join(backups, 'My notes 20261205-093015.note')
  assert.deepEqual(report, { notebook, added: [{ image, page: 3, as: 'ink', place: 'middle' }, { image, page: 4, as: 'ink', place: 'middle' }], pages: 4, backup })
  assert.ok(readFileSync(backup).equals(Buffer.from(real)), 'the copy is the notebook as it was')
  assert.deepEqual(readdirSync(backups), ['My notes 20261205-093015.note'])
  const pages = supernote.notebook(readFileSync(notebook)).pages
  assert.deepEqual([pages.length, pages[2].ink().data[936 * 1404 + 702], pages[3].ink().data[936 * 1404 + 702]], [4, 0, 0])

  await assert.rejects(add(['--to', notebook]), /give at least one image/)
  await assert.rejects(add([image]), /--to <notebook.note>/)
  await assert.rejects(add([image, '--to', notebook, '--after', 'two']), /--after: "two" is not a page number/)
  await assert.rejects(add([image, '--to', notebook, '--after', '9', '--backups', backups]), /My notes\.note: no page 9 to add after/)
  await assert.rejects(add([image, '--to', notebook, '--out', join(folder, 'x.pdf')]), /must end in .note/)
  await assert.rejects(add([image, '--to', join(folder, 'missing.note')]), /ENOENT/)
  writeFileSync(join(folder, 'words.txt'), 'not an image')
  await assert.rejects(add([join(folder, 'words.txt'), '--to', notebook, '--backups', backups]), /words\.txt: /)
  assert.equal(supernote.notebook(readFileSync(notebook)).pages.length, 4, 'a mistake changes nothing')
  assert.deepEqual(readdirSync(backups), ['My notes 20261205-093015.note'], 'and keeps no copy')

  // A second add in the same second keeps both copies: the first is never written over.
  const again = await add([image, '--to', notebook, '--backups', backups], NOW)
  assert.equal(again.backup, join(backups, 'My notes 20261205-093015 (2).note'))
  assert.ok(readFileSync(backup).equals(Buffer.from(real)), 'the first copy is still the notebook as it was')
  assert.equal(supernote.notebook(readFileSync(again.backup as string)).pages.length, 4)
  assert.equal(supernote.notebook(readFileSync(notebook)).pages.length, 5)
})

test('freehand supernote add and note: --out never replaces a file that is already there', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'freehand-out-test-'))
  const [image, notebook, taken] = [join(folder, 'shot.png'), join(folder, 'My notes.note'), join(folder, 'taken.note')]
  writeFileSync(image, encodePng(gray(300, 300, 0)))
  writeFileSync(notebook, fixture('blank-a6x-3.26.40-two-pages.note'))
  writeFileSync(taken, 'mine')
  await assert.rejects(add([image, '--to', notebook, '--out', taken]), /taken\.note is already there/)
  await assert.rejects(note([image, '--out', taken]), /taken\.note is already there/)
  assert.equal(readFileSync(taken, 'utf8'), 'mine')
  await assert.rejects(add([image, '--to', notebook, '--out', join(folder, '.', 'My notes.note')]), /--out is the notebook itself/)
  assert.equal(supernote.notebook(readFileSync(notebook)).pages.length, 2)
})
