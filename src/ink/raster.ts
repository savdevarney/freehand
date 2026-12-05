/**
 * Pictures of ink as plain pixel buffers, and the few operations Freehand needs on them: write and
 * read a PNG, find what is ink, and grow or shrink a mask. No image library: a page is one byte a
 * pixel, and Node's zlib does the rest. Any device's reader produces these, and everything after
 * a reader (the page tracker, the marks on a PDF) works on them.
 */
import { crc32, deflateSync, inflateSync } from 'node:zlib'

/** A picture, one byte a pixel: 0 is black and 255 is white. */
export interface Gray { width: number; height: number; data: Uint8Array }
/** A picture in colour, three bytes a pixel. */
export interface Rgb { width: number; height: number; data: Uint8Array }
/** A PNG's pixels as red, green, blue and alpha, four bytes a pixel. */
export interface Rgba { width: number; height: number; data: Uint8Array }

/** Paler than this is paper, darker is ink. A stroke's soft edge is still ink; a faint smudge is not. */
const INK_BELOW = 215

export function gray(width: number, height: number, fill = 255): Gray {
  return { width, height, data: new Uint8Array(width * height).fill(fill) }
}

/** A mask of the picture's ink: 255 where there is ink, 0 where there is paper. */
export function inkMask(picture: Gray): Gray {
  const data = new Uint8Array(picture.data.length)
  for (let i = 0; i < data.length; i++) data[i] = picture.data[i] < INK_BELOW ? 255 : 0
  return { width: picture.width, height: picture.height, data }
}

/** The part of a picture inside a box (left, top, right, bottom), with some room around it, kept inside the picture. */
export function crop(picture: Gray, box: readonly [number, number, number, number], room = 0): Gray {
  const x0 = Math.max(0, Math.min(picture.width, box[0] - room)), y0 = Math.max(0, Math.min(picture.height, box[1] - room))
  const x1 = Math.max(x0, Math.min(picture.width, box[2] + room)), y1 = Math.max(y0, Math.min(picture.height, box[3] + room))
  const out = gray(x1 - x0, y1 - y0)
  for (let y = y0; y < y1; y++) out.data.set(picture.data.subarray(y * picture.width + x0, y * picture.width + x1), (y - y0) * out.width)
  return out
}

/** Whether the picture has no ink on it at all. */
export function isBlank(picture: Gray): boolean {
  return picture.data.every((v) => v >= INK_BELOW)
}

/**
 * One pass of a square min or max filter over a mask of 0s and 255s, along rows or columns. At the
 * picture's edge the square is cut off, which gives the same result as repeating the edge pixels.
 */
function pass(mask: Gray, size: number, grow: boolean, alongRows: boolean): Gray {
  const { width, height, data } = mask
  const out = new Uint8Array(data.length)
  const half = size >> 1
  const [lines, length, step, stride] = alongRows ? [height, width, 1, width] : [width, height, width, 1]
  const sums = new Int32Array(length + 1)
  for (let l = 0; l < lines; l++) {
    const start = l * stride
    for (let i = 0; i < length; i++) sums[i + 1] = sums[i] + (data[start + i * step] ? 1 : 0)
    for (let i = 0; i < length; i++) {
      const from = Math.max(0, i - half), to = Math.min(length, i + half + 1)
      const inked = sums[to] - sums[from]
      out[start + i * step] = (grow ? inked > 0 : inked === to - from) ? 255 : 0
    }
  }
  return { width, height, data: out }
}

/** Grows a mask: a pixel is set when any pixel in the square around it is. */
export function grow(mask: Gray, size: number): Gray {
  return pass(pass(mask, size, true, true), size, true, false)
}

/** Shrinks a mask: a pixel stays set only when every pixel in the square around it is. */
export function shrink(mask: Gray, size: number): Gray {
  return pass(pass(mask, size, false, true), size, false, false)
}

/** The first mask without the second. */
export function without(mask: Gray, other: Gray): Gray {
  const data = new Uint8Array(mask.data.length)
  for (let i = 0; i < data.length; i++) data[i] = mask.data[i] && !other.data[i] ? 255 : 0
  return { width: mask.width, height: mask.height, data }
}

const SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)

function chunk(type: string, body: Uint8Array): Buffer {
  const out = Buffer.alloc(body.length + 12)
  out.writeUInt32BE(body.length, 0)
  out.write(type, 4, 'latin1')
  out.set(body, 8)
  out.writeUInt32BE(crc32(out.subarray(4, body.length + 8)), body.length + 8)
  return out
}

/** A PNG of the picture: 8 bits a channel, grey or colour by its shape. */
export function encodePng(picture: Gray | Rgb): Buffer {
  const { width, height, data } = picture
  const channels = data.length / (width * height)
  if (channels !== 1 && channels !== 3) throw new Error('a picture is one byte a pixel, or three')
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, channels === 1 ? 0 : 2, 0, 0, 0], 8)
  const row = width * channels
  const raw = Buffer.alloc((row + 1) * height) // each row starts with its filter: 0, none
  for (let y = 0; y < height; y++) raw.set(data.subarray(y * row, (y + 1) * row), y * (row + 1) + 1)
  return Buffer.concat([SIGNATURE, chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array(0))])
}

/** How many values a pixel has, by PNG colour type. */
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }

/**
 * A PNG's pixels. Reads what a device or an image tool ordinarily writes: 8 bits a channel (a
 * palette may use fewer), not interlaced. Anything else is an error that says so.
 */
export function decodePng(file: Uint8Array): Rgba {
  const buf = Buffer.from(file.buffer, file.byteOffset, file.byteLength)
  if (!SIGNATURE.every((b, i) => buf[i] === b)) throw new Error('not a PNG')
  let width = 0, height = 0, depth = 0, type = 0, interlace = 0
  let palette: Buffer | undefined, transparent: Buffer | undefined
  const parts: Buffer[] = []
  for (let at = 8; at + 8 <= buf.length;) {
    const length = buf.readUInt32BE(at)
    const name = buf.toString('latin1', at + 4, at + 8)
    const body = buf.subarray(at + 8, at + 8 + length)
    if (name === 'IHDR') [width, height, depth, type, interlace] = [body.readUInt32BE(0), body.readUInt32BE(4), body[8], body[9], body[12]]
    else if (name === 'PLTE') palette = body
    else if (name === 'tRNS') transparent = body
    else if (name === 'IDAT') parts.push(body)
    else if (name === 'IEND') break
    at += length + 12
  }
  const channels = CHANNELS[type]
  if (!channels || interlace || (type === 3 ? depth > 8 : depth !== 8)) {
    throw new Error(`a PNG this can't read (colour type ${type}, ${depth} bits${interlace ? ', interlaced' : ''})`)
  }
  const bytes = Math.max(1, (channels * depth) >> 3) // bytes a pixel, for the row filters
  const row = Math.ceil((width * channels * depth) / 8)
  const raw = inflateSync(Buffer.concat(parts))
  const lines = Buffer.alloc(row * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (row + 1)]
    const line = raw.subarray(y * (row + 1) + 1, (y + 1) * (row + 1))
    const out = lines.subarray(y * row, (y + 1) * row)
    const up = y ? lines.subarray((y - 1) * row, y * row) : undefined
    for (let x = 0; x < row; x++) {
      const a = x >= bytes ? out[x - bytes] : 0, b = up ? up[x] : 0, c = up && x >= bytes ? up[x - bytes] : 0
      let add = 0
      if (filter === 1) add = a
      else if (filter === 2) add = b
      else if (filter === 3) add = (a + b) >> 1
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c)
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      } else if (filter !== 0) throw new Error('a damaged PNG')
      out[x] = (line[x] + add) & 255
    }
  }
  const data = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const to = (y * width + x) * 4
      const from = y * row + x * channels
      let r: number, g: number, b: number, alpha = 255
      if (type === 3) {
        const shift = 8 - depth - ((x * depth) & 7)
        const index = depth === 8 ? lines[y * row + x] : (lines[y * row + ((x * depth) >> 3)] >> shift) & ((1 << depth) - 1)
        if (!palette || index * 3 + 2 >= palette.length) throw new Error('a damaged PNG')
        ;[r, g, b] = [palette[index * 3], palette[index * 3 + 1], palette[index * 3 + 2]]
        if (transparent && index < transparent.length) alpha = transparent[index]
      } else if (type === 0 || type === 4) {
        r = g = b = lines[from]
        if (type === 4) alpha = lines[from + 1]
        else if (transparent && transparent.readUInt16BE(0) === r) alpha = 0
      } else {
        ;[r, g, b] = [lines[from], lines[from + 1], lines[from + 2]]
        if (type === 6) alpha = lines[from + 3]
        else if (transparent && transparent.readUInt16BE(0) === r && transparent.readUInt16BE(2) === g && transparent.readUInt16BE(4) === b) alpha = 0
      }
      data.set([r, g, b, alpha], to)
    }
  }
  return { width, height, data }
}
