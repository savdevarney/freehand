import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deflateSync } from 'node:zlib'
import { createCanvas } from '@napi-rs/canvas'
import { decodePng, encodePng, gray, grow, inkMask, isBlank, shrink, without, type Gray } from './raster.ts'

/** A PNG put together by hand, to reach the kinds encodePng never writes. */
function png(width: number, height: number, depth: number, type: number, rows: number[][], extra: [string, number[]][] = [], interlace = 0): Uint8Array {
  const chunk = (name: string, body: Uint8Array): Buffer => {
    const out = Buffer.alloc(body.length + 12) // the check at the end is left empty: the reader doesn't look at it
    out.writeUInt32BE(body.length, 0)
    out.write(name, 4, 'latin1')
    out.set(body, 8)
    return out
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([depth, type, 0, 0, interlace], 8)
  return Buffer.concat([
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), chunk('IHDR', header),
    ...extra.map(([name, body]) => chunk(name, Uint8Array.from(body))),
    chunk('IDAT', deflateSync(Uint8Array.from(rows.flat()))), chunk('IEND', new Uint8Array(0)),
  ])
}

/** The mask as rows of # and ., to compare by eye. */
const rows = (mask: Gray): string[] => Array.from({ length: mask.height }, (_, y) => [...mask.data.subarray(y * mask.width, (y + 1) * mask.width)].map((v) => (v ? '#' : '.')).join(''))
const mask = (...lines: string[]): Gray => ({ width: lines[0].length, height: lines.length, data: Uint8Array.from(lines.join('').split('').map((c) => (c === '#' ? 255 : 0))) })

test('a picture written as a PNG reads back the same, in grey and in colour', () => {
  const grey = { width: 3, height: 2, data: Uint8Array.of(0, 100, 255, 7, 214, 215) }
  const back = decodePng(encodePng(grey))
  assert.deepEqual([back.width, back.height], [3, 2])
  assert.deepEqual([...back.data].filter((_, i) => i % 4 === 0), [...grey.data])
  assert.ok(back.data.every((v, i) => i % 4 !== 3 || v === 255))
  const colour = { width: 2, height: 1, data: Uint8Array.of(214, 0, 0, 255, 214, 64) }
  assert.deepEqual([...decodePng(encodePng(colour)).data], [214, 0, 0, 255, 255, 214, 64, 255])
  assert.throws(() => encodePng({ width: 2, height: 2, data: new Uint8Array(8) }), /one byte a pixel, or three/)
})

test('a PNG from an image tool reads: see-through colour, with every kind of row filter', () => {
  const canvas = createCanvas(40, 30)
  const ctx = canvas.getContext('2d')
  const blend = ctx.createLinearGradient(0, 0, 40, 30)
  blend.addColorStop(0, 'rgba(255, 0, 0, 1)')
  blend.addColorStop(1, 'rgba(0, 0, 255, 0.2)')
  ctx.fillStyle = blend
  ctx.fillRect(3, 2, 30, 25)
  const read = decodePng(canvas.toBuffer('image/png'))
  // compare colours where the picture is opaque enough for them to survive being stored
  const drawn = ctx.getImageData(0, 0, 40, 30).data
  assert.deepEqual([read.width, read.height], [40, 30])
  assert.deepEqual([...read.data], [...drawn])
})

test('a PNG with a palette reads, at eight bits and at one, with its see-through entries', () => {
  const palette: [string, number[]][] = [['PLTE', [255, 255, 255, 10, 20, 30]], ['tRNS', [0]]]
  const eight = decodePng(png(2, 1, 8, 3, [[0, 1, 0]], palette))
  assert.deepEqual([...eight.data], [10, 20, 30, 255, 255, 255, 255, 0])
  const one = decodePng(png(10, 1, 1, 3, [[0, 0b10000000, 0b01000000]], palette))
  assert.deepEqual([0, 1, 8, 9].map((x) => one.data[x * 4]), [10, 255, 255, 10])
  assert.throws(() => decodePng(png(1, 1, 8, 3, [[0, 5]], palette)), /damaged/)
})

test('grey with alpha, and grey or colour with one see-through value', () => {
  assert.deepEqual([...decodePng(png(2, 1, 8, 4, [[0, 9, 128, 200, 0]])).data], [9, 9, 9, 128, 200, 200, 200, 0])
  assert.deepEqual([...decodePng(png(2, 1, 8, 0, [[0, 9, 200]], [['tRNS', [0, 200]]])).data], [9, 9, 9, 255, 200, 200, 200, 0])
  assert.deepEqual([...decodePng(png(1, 1, 8, 2, [[0, 1, 2, 3]], [['tRNS', [0, 1, 0, 2, 0, 3]]])).data], [1, 2, 3, 0])
})

test('a file that is not a PNG, or a kind this does not read, says so', () => {
  assert.throws(() => decodePng(Buffer.from('not a picture at all')), /not a PNG/)
  assert.throws(() => decodePng(png(1, 1, 16, 0, [[0, 0, 0]])), /can't read \(colour type 0, 16 bits\)/)
  assert.throws(() => decodePng(png(1, 1, 8, 0, [[0, 0]], [], 1)), /interlaced/)
  assert.throws(() => decodePng(png(1, 1, 8, 0, [[9, 0]])), /damaged/)
})

test('ink is anything darker than pale grey, and a page with none is blank', () => {
  const page = { width: 4, height: 1, data: Uint8Array.of(0, 214, 215, 255) }
  assert.deepEqual([...inkMask(page).data], [255, 255, 0, 0])
  assert.ok(!isBlank(page))
  assert.ok(isBlank({ width: 2, height: 1, data: Uint8Array.of(215, 255) }))
  assert.ok(isBlank(gray(3, 3)))
  assert.ok(!isBlank(gray(3, 3, 0)))
})

test('growing a mask spreads it by half the square each way; shrinking takes the same away', () => {
  const dot = mask('.......', '.......', '...#...', '.......', '.......')
  assert.deepEqual(rows(grow(dot, 3)), ['.......', '..###..', '..###..', '..###..', '.......'])
  assert.deepEqual(rows(shrink(grow(dot, 3), 3)), rows(dot))
  assert.deepEqual(rows(shrink(dot, 3)), rows(mask('.......', '.......', '.......', '.......', '.......')), 'a dot is thinner than the square')
})

test('at the edge the square is cut off: ink against the edge does not shrink away from it', () => {
  const band = mask('####', '####', '####', '....', '....')
  assert.deepEqual(rows(shrink(band, 3)), ['####', '####', '....', '....', '....'])
  assert.deepEqual(rows(grow(mask('#...', '....'), 3)), ['##..', '##..'])
})

test('one mask without another', () => {
  assert.deepEqual(rows(without(mask('###.'), mask('.#.#'))), ['#.#.'])
})
