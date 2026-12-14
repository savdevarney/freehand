import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCanvas } from '@napi-rs/canvas'
import { decodePng, encodePng, gray, type Gray } from '../../ink/raster.ts'
import { addPages } from './add.ts'
import { add, note } from './cli.ts'
import { DIGITIZERS, elementList, pictureElement, readElementList, readPictureElement, type PictureElement } from './element.ts'
import { parse } from './format.ts'
import { supernote } from './notebook.ts'
import { PATTERNS, writeNotebook } from './write.ts'

const fixture = (name: string): Uint8Array => readFileSync(join(import.meta.dirname, 'fixtures', name))
const NOW = new Date(2026, 11, 14, 9, 30, 15, 42)
const fixed = { now: NOW, random: () => 'abcdefABCDEF' }
const NOMAD = { width: 1404, height: 1872 }

/** A made-up test pattern: a frame, a cross and a grey square. */
function pattern(width: number, height: number): Gray {
  const picture = gray(width, height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const edge = x < 4 || y < 4 || x >= width - 4 || y >= height - 4
      const cross = Math.abs(x * height - y * width) < 3 * width || Math.abs((width - x) * height - y * width) < 3 * width
      const square = x > width / 3 && x < (2 * width) / 3 && y > height / 3 && y < (2 * height) / 3
      picture.data[y * width + x] = edge || cross ? 0 : square ? 128 : 255
    }
  }
  return picture
}

/** A picture element made from a test pattern, as `add` makes one on a Nomad. */
function made(rect: PictureElement['rect'] = [96, 230, 520, 344], page = 7): { element: PictureElement; bytes: Uint8Array } {
  const fitted = encodePng(pattern(rect[2], rect[3]))
  const element: PictureElement = { page, rect, screen: NOMAD, digitizer: DIGITIZERS.N6, original: encodePng(pattern(800, 530)), fitted }
  return { element, bytes: pictureElement(element) }
}

const b64 = (s: string): string => Buffer.from(s).toString('base64')

test('a picture element is laid out field for field like the ones a Nomad wrote', () => {
  const { element, bytes } = made()
  const b = Buffer.from(bytes)
  const i32 = (at: number): number => b.readInt32LE(at)
  const ints = (at: number, n: number): number[] => Array.from({ length: n }, (_, i) => i32(at + i * 4))
  const text = (at: number): string => b.toString('latin1', at, at + 52)

  assert.deepEqual(ints(0, 12), [0, 0, 0, 0, 32, 32, 0, 7, 0, 0, 5000, 0], 'the head, with the page at 28')
  assert.equal(text(48), 'bitmap'.padEnd(52, '\0'), 'its kind')
  assert.deepEqual(ints(100, 7), [96, 230, 0, 0, 844, 802, 26], 'where it is; right and bottom 228 beyond, as on the device')
  assert.deepEqual(ints(128, 2), [15819, 11864], 'the Nomad\'s digitizer, height then width')
  assert.equal(text(136), 'superNoteNote'.padEnd(52, '\0'))
  assert.deepEqual(ints(188, 6), [1, 0, 0, 0, 0, 0])
  // The very numbers the device wrote for a picture at 96,230, 520 x 344: y down, x in from the right.
  assert.deepEqual(ints(212, 11), [5, 1945, 11052, 4853, 11052, 4853, 6655, 1945, 6655, 1945, 11052], 'the corners in digitizer units')
  assert.deepEqual([i32(256), i32(270), i32(294)], [5, 5, 5], 'five pressures, five angles, five flags')
  assert.deepEqual([...b.subarray(298, 303)], [1, 1, 1, 1, 1])
  assert.equal(i32(381), 5)
  assert.deepEqual(Array.from({ length: 10 }, (_, i) => b.readFloatLE(385 + i * 4)), [96, 230, 96, 574, 616, 574, 616, 230, 96, 230], 'the corners in page pixels')
  assert.equal(i32(425), 1)
  assert.ok(b.subarray(429, 449).every((v) => v === 0xff))
  assert.equal(b.readDoubleLE(449), 1)
  assert.deepEqual([b.readUInt32LE(466), b.readUInt32LE(470), b.readUInt32LE(474), b[478]], [1404, 1872, 2000000, 0], 'the page, then 2,000,000')

  const length = b.readUInt32LE(479)
  const fields = b.toString('latin1', 483, 483 + length).split(',')
  const r = b64('96,230,520,344')
  assert.deepEqual(fields.slice(0, 12), [b64('0'), b64('0'), b64('2000000'), b64('none'), r, r, b64('none'), b64('none'), b64('none'), b64('0'), b64('0.0'), b64('none')])
  assert.deepEqual(fields.slice(14), [b64('0.0'), b64('0'), b64('0'), b64('0'), b64('none'), ''], 'and the list ends with a comma')
  assert.deepEqual(Buffer.from(fields[12], 'base64'), Buffer.from(element.original), 'the picture as given')
  assert.deepEqual(Buffer.from(fields[13], 'base64'), Buffer.from(element.fitted), 'the picture at its rectangle\'s size')
  const tail = b.subarray(483 + length)
  assert.deepEqual([tail.readUInt32LE(0), tail.toString('latin1', 4, 8), tail.readUInt32LE(8), tail.readUInt32LE(12), tail.length], [4, 'none', 0, 3, 25])
  assert.ok(tail.subarray(16).every((v) => v === 0))
})

test('a picture element reads back to what made it, and writes again to the same bytes', () => {
  for (const [rect, page] of [[[96, 230, 520, 344], 7], [[0, 0, 1404, 1872], 1], [[300, 400, 804, 1072], 2], [[1, 1, 1, 1], 9999]] as const) {
    const { element, bytes } = made([...rect], page)
    const back = readPictureElement(bytes)
    assert.deepEqual({ ...back, original: Buffer.from(back.original), fitted: Buffer.from(back.fitted) }, { ...element, original: Buffer.from(element.original), fitted: Buffer.from(element.fitted) })
    assert.ok(Buffer.from(pictureElement(back)).equals(Buffer.from(bytes)))
  }
  const { bytes } = made()
  const list = elementList([bytes, bytes])
  assert.deepEqual(readElementList(list).map((e) => Buffer.from(e).equals(Buffer.from(bytes))), [true, true])
  // Any byte unlike the layout is refused, not read as something else.
  for (const at of [0, 50, 124, 140, 190, 260, 430, 478, bytes.length - 3]) {
    const odd = Uint8Array.from(bytes)
    odd[at] ^= 0x01
    assert.throws(() => readPictureElement(odd), Error, `byte ${at}`)
  }
  assert.throws(() => pictureElement({ ...made().element, rect: [1300, 0, 200, 10] }), /on the page/)
})

test('a notebook\'s picture is a picture element on the main layer, with its picture as grey PNGs', () => {
  const file = writeNotebook([{ picture: page([200, 300, 600, 500]) }, {}], { pattern: PATTERNS.nomad, ...fixed })
  const parsed = parse(file)
  const [first, second] = parsed.pages
  assert.equal(second.params.TOTALPATH, '0', 'a blank page lists nothing')
  assert.equal(first.params.LAYERSEQ, 'MAINLAYER,BGLAYER')
  const at = Number(first.params.TOTALPATH)
  const elements = readElementList(file.subarray(at + 4, at + 4 + Buffer.from(file).readUInt32LE(at)))
  assert.equal(elements.length, 1)
  const element = readPictureElement(elements[0])
  assert.deepEqual([element.page, element.rect], [1, [200, 300, 400, 200]], 'with nothing said, the part of the picture that isn\'t white')
  const png = decodePng(element.fitted)
  assert.deepEqual([png.width, png.height], [400, 200])
  assert.equal(Buffer.from(element.fitted).readUInt8(25), 0, 'a grey PNG, as the device stores them')
  assert.equal(supernote.notebook(file).pages[0].ink().data[400 * 1404 + 400], 0, 'drawn on the main layer too, for readers that only read layers')
})

test('a picture element added after a page has that page\'s number; one added to a device with no known digitizer is refused', () => {
  const real = fixture('line-n5-20260016-ruler-tool.note')
  const { file, pages } = addPages(real, [{ picture: page([10, 10, 50, 50], 1920, 2560) }], { ...fixed, after: 1 })
  assert.deepEqual(pages, [2])
  const added = parse(file).pages[1]
  const at = Number(added.params.TOTALPATH)
  const element = readPictureElement(readElementList(file.subarray(at + 4, at + 4 + Buffer.from(file).readUInt32LE(at)))[0])
  assert.deepEqual([element.page, element.screen, element.digitizer], [2, { width: 1920, height: 2560 }, { width: 16224, height: 21632 }], 'the digitizer read from the notebook\'s own strokes')

  const a6x = fixture('blank-a6x-3.26.40-two-pages.note')
  assert.throws(() => addPages(a6x, [{ picture: page([10, 10, 50, 50]), where: 'element' }], fixed), /digitizer, which isn't known/)
  assert.equal(parse(addPages(a6x, [{ picture: page([10, 10, 50, 50]) }], fixed).file).pages[2].params.LAYER1 === '0', false, 'with nothing said, a layer of its own there')
})

test('freehand supernote add and note make a picture element by default, from a PNG or a JPEG', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'freehand-element-test-'))
  const png = join(folder, 'diagram.png')
  writeFileSync(png, encodePng(pattern(400, 300)))
  const jpeg = join(folder, 'diagram.jpg')
  const canvas = createCanvas(300, 200)
  const context = canvas.getContext('2d')
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, 300, 200)
  context.fillStyle = '#c03020'
  context.fillRect(50, 50, 200, 100)
  writeFileSync(jpeg, canvas.toBuffer('image/jpeg'))

  const out = join(folder, 'Pictures.note')
  const report = await note([png, jpeg, '--out', out])
  assert.deepEqual(report.pages.map((p) => p.as), ['element', 'element'])
  const file = readFileSync(out)
  for (const [i, p] of parse(file).pages.entries()) {
    const at = Number(p.params.TOTALPATH)
    const element = readPictureElement(readElementList(file.subarray(at + 4, at + 4 + file.readUInt32LE(at)))[0])
    assert.equal(element.page, i + 1)
    for (const picture of [element.original, element.fitted]) {
      assert.deepEqual([...picture.subarray(1, 4)].map((c) => String.fromCharCode(c)).join(''), 'PNG', 'a JPEG is stored as a PNG')
      assert.equal(Buffer.from(picture).readUInt8(25), 0, 'grey')
    }
    const original = decodePng(element.original)
    assert.deepEqual([original.width, original.height], i === 0 ? [400, 300] : [300, 200], 'the image at its own size')
    const fitted = decodePng(element.fitted)
    assert.deepEqual([fitted.width, fitted.height], [element.rect[2], element.rect[3]])
  }

  const notebook = join(folder, 'Notes.note')
  writeFileSync(notebook, fixture('line-n5-20260016-ruler-tool.note'))
  const added = await add([png, '--to', notebook, '--backups', join(folder, 'kept')], NOW)
  assert.equal(added.added[0].as, 'element')
  const old = join(folder, 'Old.note')
  writeFileSync(old, fixture('blank-a6x-3.26.40-two-pages.note'))
  assert.equal((await add([png, '--to', old, '--out', join(folder, 'Old copy.note')], NOW)).added[0].as, 'layer', 'a device whose digitizer isn\'t known gets a layer')
  await assert.rejects(add([png, '--to', old, '--out', join(folder, 'Old 2.note'), '--as', 'element']), /--as element: not known for/)
  await assert.rejects(note([png, '--out', join(folder, 'a6x.note'), '--device', 'a6x', '--as', 'element']), /--as element: not known for the a6x/)
})

/** A page-sized picture with a black rectangle (left, top, right, bottom). */
function page([x0, y0, x1, y1]: number[], width = 1404, height = 1872): Gray {
  const picture = gray(width, height)
  for (let y = y0; y < y1; y++) picture.data.fill(0, y * width + x0, y * width + x1)
  return picture
}
