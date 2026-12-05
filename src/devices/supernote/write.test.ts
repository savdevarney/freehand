import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { encodePng, gray, type Gray } from '../../ink/raster.ts'
import { note } from './cli.ts'
import { parse } from './format.ts'
import { imagePage, place } from './image.ts'
import { decodeRle, supernote } from './notebook.ts'
import { PATTERNS, encodeRle, greyCode, patternFrom, storedGrey, writeNotebook } from './write.ts'

const fixture = (name: string): Uint8Array => readFileSync(join(import.meta.dirname, 'fixtures', name))
const NOW = new Date(2026, 11, 5, 9, 30, 15, 42)
const options = (device: string) => ({ pattern: PATTERNS[device], now: NOW, random: () => 'abcdefABCDEF' })

/** A page with a rectangle of one grey. */
function page(device: string, [x0, y0, x1, y1]: number[], value = 0): Gray {
  const { width, height } = PATTERNS[device]
  const picture = gray(width, height)
  for (let y = y0; y < y1; y++) picture.data.fill(value, y * width + x0, y * width + x1)
  return picture
}

test('a blank page packs to the very bytes the device writes for one', () => {
  for (const [name, device] of [['blank-a6x-3.26.40-two-pages.note', 'a6x'], ['line-n5-20260016-ruler-tool.note', 'manta']]) {
    const written = parse(fixture(name)).pages.at(-1)?.layers[0].content
    assert.deepEqual(Buffer.from(encodeRle(page(device, [0, 0, 0, 0]))), Buffer.from(written as Uint8Array), name)
  }
})

test('runs of every length, and every grey, unpack to what was packed', () => {
  // One row whose runs are each of the lengths that pack differently, in greys that are and aren't kept exactly.
  const runs = [1, 2, 127, 128, 129, 130, 255, 256, 16383, 16384, 16385, 16384 + 129, 40000, 3]
  const greys = [0, 5, 8, 15, 100, 0x61, 0x65, 200, 239, 240, 255, 97, 128, 254]
  const width = runs.reduce((a, b) => a + b, 0)
  const picture = gray(width, 1)
  let at = 0
  runs.forEach((run, i) => { picture.data.fill(greys[i], at, at + run); at += run })
  const back = decodeRle(encodeRle(picture), width, 1, true)
  assert.deepEqual(Buffer.from(back.data), Buffer.from(picture.data.map(storedGrey)))
  assert.deepEqual([0, 7, 8, 100, 239, 240, 255].map(greyCode), [0x61, 0x61, 0x0f, 0x6f, 0xef, 0x62, 0x62], 'black, fifteen greys, and paper is see-through')
  for (let v = 0; v < 256; v++) assert.ok(!(greyCode(v) > 0x62 && greyCode(v) <= 0x68), `grey ${v} is never one of the pen codes`)
})

test('a picture can be the page\'s template, ink on the main layer, or a layer of its own, and reads back', () => {
  const picture = page('nomad', [100, 200, 500, 600], 100)
  const file = writeNotebook([{ picture, where: 'template' }, { picture, where: 'ink' }, { picture, where: 'layer' }, { picture }, {}], options('nomad'))
  const pages = supernote.notebook(file).pages
  const at = (g: Gray, x: number, y: number): number => g.data[y * g.width + x]
  for (const [i, p] of pages.slice(0, 4).entries()) assert.deepEqual([at(p.picture(), 300, 400), at(p.picture(), 50, 50)], [storedGrey(100), 255], `page ${i + 1}`)
  assert.equal(at(pages[0].ink(), 300, 400), 255, 'a template is not ink')
  assert.deepEqual(pages[3].layers().map((l) => l.name), ['Main Layer', 'Layer 1'], 'a layer of its own unless told otherwise')
  assert.equal(at(pages[1].ink(), 300, 400), storedGrey(100))
  assert.deepEqual(pages[2].layers().map((l) => [l.name, l.showing]), [['Main Layer', true], ['Layer 1', true]], 'the main layer is on top, to write on')
  assert.equal(at(pages[2].layers()[1].picture(), 300, 400), storedGrey(100))
  assert.equal(at(pages[2].layers()[0].picture(), 300, 400), 255)
  assert.ok(pages[4].picture().data.every((v) => v === 255), 'a page with no picture is blank')
  // The same picture as two pages' template is stored once.
  const twice = writeNotebook([{ picture, where: 'template' }, { picture, where: 'template' }], options('nomad'))
  const once = writeNotebook([{ picture, where: 'template' }], options('nomad'))
  assert.ok(twice.length - once.length < 3000, `the second page adds its records, not the picture again (${twice.length - once.length} bytes)`)
})

test('on a layer an image\'s own white covers the template, and the page around it shows through', () => {
  const picture = page('nomad', [100, 200, 500, 600], 100)
  const codes = (bytes: Uint8Array): Set<number> => new Set(bytes.filter((_, i) => i % 2 === 0))
  assert.deepEqual([...codes(encodeRle(picture))].sort((a, b) => a - b), [0x62, 0x6f], 'with no box, white is see-through everywhere')
  const solid = encodeRle(picture, [50, 150, 600, 600])
  assert.deepEqual([...codes(solid)].sort((a, b) => a - b), [0x62, 0x65, 0x6f], 'the device\'s white ink inside the box')
  const back = decodeRle(solid, 1404, 1872, true)
  const at = (x: number, y: number): number => back.data[y * 1404 + x]
  assert.deepEqual([at(300, 400), at(60, 160), at(649, 749)], [storedGrey(100), 0xfe, 0xfe], 'the image, and its white to the box\'s last pixel')
  assert.deepEqual([at(49, 160), at(650, 400), at(300, 149), at(300, 750)], [at(0, 0), at(0, 0), at(0, 0), at(0, 0)], 'outside the box is as clear as the corner')
  assert.notEqual(at(0, 0), 0xfe)
  // A box that runs off the page is cut to it.
  assert.equal(encodeRle(picture, [-500, -500, 5000, 5000]).length, encodeRle(picture, [0, 0, 1404, 1872]).length)
  // A page that says so keeps the box: on a layer, and on the main layer, never in a template.
  const file = writeNotebook([{ picture, where: 'layer', box: [50, 150, 600, 600] }, { picture, where: 'template', box: [50, 150, 600, 600] }], options('nomad'))
  const layer = parse(file).pages[0].layers.find((l) => l.params.LAYERNAME === 'LAYER1')
  assert.deepEqual(Buffer.from(layer?.content ?? []), Buffer.from(solid))
  assert.ok(!codes(parse(file).pages[1].layers.find((l) => l.params.LAYERNAME === 'BGLAYER')?.content ?? new Uint8Array()).has(0x65))
})

test('a notebook is laid out the way the device lays out its own', () => {
  const pairs = (params: Record<string, unknown>): string[] => Object.keys(params)
  for (const [name, device] of [['line-n5-20260016-ruler-tool.note', 'manta'], ['blank-a6x-3.26.40-two-pages.note', 'a6x']]) {
    const real = parse(fixture(name))
    const bytes = writeNotebook([{}, { picture: page(device, [10, 10, 20, 20]), where: 'ink' }], options(device))
    const made = parse(bytes)
    assert.equal(made.version, real.version, name)
    assert.deepEqual([made.width, made.height], [real.width, real.height])
    assert.deepEqual(pairs(made.header), pairs(real.header), 'the header\'s keys, in order')
    for (const key of pairs(real.header).filter((k) => !['FILE_ID', 'FINALOPERATION_PAGE', 'FILE_RECOGN_TYPE', 'FILE_RECOGN_LANGUAGE'].includes(k))) assert.equal(made.header[key], real.header[key], key)
    assert.deepEqual(pairs(made.pages[0].params), pairs(real.pages[0].params), 'a page\'s keys, in order')
    for (const key of ['PAGESTYLE', 'PAGESTYLEMD5', 'LAYERINFO', 'LAYERSEQ', 'LAYER1', 'ORIENTATION', 'DISABLE', 'THUMBNAILTYPE']) assert.equal(made.pages[0].params[key], real.pages[0].params[key], key)
    assert.deepEqual(pairs(made.pages[0].layers[0].params), pairs(real.pages[0].layers[0].params), 'a layer\'s keys, in order')
    const kinds = (footer: Record<string, unknown>): string[] => pairs(footer).map((k) => k.replace(/\d+$/, '#')).filter((k, i, all) => all.indexOf(k) === i)
    assert.deepEqual(kinds(made.footer), kinds(real.footer), 'the footer\'s kinds of key, in order')
    // The file starts and ends as the device's does.
    const text = (b: Uint8Array): string => Buffer.from(b).toString('latin1')
    assert.equal(text(bytes.subarray(0, 24)), text(fixture(name).subarray(0, 24)))
    assert.equal(text(bytes.subarray(-8, -4)), 'tail')
    assert.equal(made.footer.FILE_FEATURE, '24')
  }
})

test('ids are made the way the device makes them: a letter, the time, and twelve letters and digits', () => {
  const file = writeNotebook([{}, {}], options('nomad'))
  const notebook = supernote.notebook(file)
  assert.equal(notebook.id, 'F20261205093015042000abcdefABCDEF')
  assert.deepEqual(notebook.pages.map((p) => [p.id, p.created]), [['P20261205093015042001abcdefABCDEF', '2026-12-05'], ['P20261205093015042002abcdefABCDEF', '2026-12-05']])
  const real = supernote.notebook(fixture('line-n5-20260016-ruler-tool.note'))
  assert.equal(notebook.id?.length, real.id?.length)
  assert.equal(notebook.pages[0].id?.length, real.pages[0].id?.length)
  // Without a time and letters given, two notebooks never share an id.
  const [a, b] = [writeNotebook([{}], { pattern: PATTERNS.nomad }), writeNotebook([{}], { pattern: PATTERNS.nomad })].map((f) => supernote.notebook(f))
  assert.notEqual(a.id, b.id)
  assert.match(a.pages[0].id ?? '', /^P\d{20}[A-Za-z0-9]{12}$/)
})

test('the pattern of a notebook the device wrote is the pattern to write for that device', () => {
  const like = patternFrom(fixture('line-n5-20260016-ruler-tool.note'))
  const { header, ...rest } = PATTERNS.manta
  assert.deepEqual({ ...like, name: rest.name, from: rest.from }, { ...rest, header: like.header })
  assert.deepEqual(like.header.map(([k]) => k), header.map(([k]) => k))
  const made = supernote.notebook(writeNotebook([{ picture: page('manta', [5, 5, 50, 50]), where: 'ink' }], { pattern: like }))
  assert.equal(made.pages[0].picture().data[10 * 1920 + 10], 0)
  assert.notEqual(made.id, supernote.notebook(fixture('line-n5-20260016-ruler-tool.note')).id, 'a new notebook has its own id')
  assert.throws(() => patternFrom(fixture('test-a5x-20220011-old-pen-ids.note')), /older format \(20220011\)/)
})

test('what can\'t be written says so', () => {
  assert.throws(() => writeNotebook([], options('nomad')), /at least one page/)
  assert.throws(() => writeNotebook([{ picture: gray(100, 100) }], options('nomad')), /page 1's picture is 100 x 100, and the nomad's screen is 1404 x 1872/)
})

test('an image is placed at the top with room under it, in the middle, or over the whole page', () => {
  const screen = { width: 1404, height: 1872 }
  assert.deepEqual(place({ width: 2000, height: 1000 }, screen, 'top'), [70, 70, 1264, 632], 'as wide as the page allows, a margin from the top')
  assert.deepEqual(place({ width: 2000, height: 1000 }, screen, 'middle'), [70, 620, 1264, 632])
  assert.deepEqual(place({ width: 1000, height: 4000 }, screen, 'top'), [486, 70, 433, 1732], 'a tall image is as tall as the page allows')
  assert.deepEqual(place({ width: 100, height: 50 }, screen, 'top'), [552, 70, 300, 150], 'a small image is made larger, three times at most')
  assert.deepEqual(place({ width: 1000, height: 1000 }, screen, 'fill'), [-234, 0, 1872, 1872], 'cut evenly at the sides')
})

test('an image file becomes a page: scaled, on white, as greys', async () => {
  const image = gray(200, 100, 0)
  const { picture, box } = await imagePage(encodePng(image), PATTERNS.nomad, 'top')
  assert.deepEqual(box, [402, 70, 600, 300], 'where the image is on the page')
  assert.deepEqual([picture.width, picture.height], [1404, 1872])
  const at = (x: number, y: number): number => picture.data[y * 1404 + x]
  // 200 x 100 made three times larger, centred, 70 from the top: 402..1002 across, 70..370 down.
  assert.deepEqual([at(700, 200), at(410, 80), at(995, 360)], [0, 0, 0])
  assert.deepEqual([at(700, 20), at(300, 200), at(1100, 200), at(700, 500)], [255, 255, 255, 255])
})

test('freehand supernote note: images in, a notebook out, and a mistake in what was asked says what', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'freehand-note-test-'))
  const [one, two, out] = [join(folder, 'one.png'), join(folder, 'two.png'), join(folder, 'Sketches.note')]
  writeFileSync(one, encodePng(gray(300, 300, 0)))
  writeFileSync(two, encodePng(gray(300, 300, 128)))
  const report = await note([one, two, '--out', out, '--as', 'ink', '--place', 'middle'])
  assert.deepEqual(report, { notebook: out, device: 'nomad', pages: [{ image: one, as: 'ink', place: 'middle' }, { image: two, as: 'ink', place: 'middle' }] })
  const pages = supernote.notebook(readFileSync(out)).pages
  assert.deepEqual(pages.map((p) => p.ink().data[936 * 1404 + 702]), [0, storedGrey(128)])

  const like = join(folder, 'manta.note')
  await note([one, '--out', like, '--like', join(import.meta.dirname, 'fixtures', 'line-n5-20260016-ruler-tool.note')])
  assert.equal(supernote.notebook(readFileSync(like)).pages[0].picture().width, 1920)

  await assert.rejects(note(['--out', out]), /give at least one image/)
  await assert.rejects(note([one]), /--out <name.note>/)
  await assert.rejects(note([one, '--out', join(folder, 'x.pdf')]), /must end in .note/)
  await assert.rejects(note([one, '--out', out, '--as', 'sticker']), /--as: no "sticker". Use layer, ink, template/)
  await assert.rejects(note([one, '--out', out, '--device', 'kindle']), /--device: no "kindle". Use nomad, manta, a6x, or --like/)
  await assert.rejects(note([join(folder, 'missing.png'), '--out', out]), /ENOENT/)
  writeFileSync(join(folder, 'notes.txt'), 'not an image')
  await assert.rejects(note([join(folder, 'notes.txt'), '--out', out]), /notes\.txt: /)
})

test('the Supernote section stands on its own: it leans on the rest of Freehand in three places only', () => {
  // What a separate Supernote package would have to bring along: the Reader types, the picture helpers, and two text helpers.
  const allowed = new Set(['../device.ts', '../../ink/raster.ts', '../../ink/text.ts'])
  for (const file of readdirSync(import.meta.dirname).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))) {
    const source = readFileSync(join(import.meta.dirname, file), 'utf8')
    for (const [, from] of source.matchAll(/^import .* from '([^']+)'$/gm)) {
      assert.ok(from.startsWith('node:') || from.startsWith('./') || from === '@napi-rs/canvas' || allowed.has(from), `${file} imports ${from}`)
    }
  }
})
