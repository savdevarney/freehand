/**
 * A picture as the device keeps one: an element in the page's list of elements (`TOTALPATH`), the
 * way a Nomad stores a picture put on a page with its own tools or by a plugin.
 *
 * Why it matters: when anything rewrites a page on the device (a plugin putting something on it,
 * or the device saving it), the device draws every layer again from that list. A picture that is
 * only painted into a layer, with no element, is wiped then. A picture element is drawn again.
 *
 * Experimental. Ratta doesn't publish the format. The layout below is read from the picture
 * elements in one Nomad (A6 X2) notebook of December 2026, file version 20260016: seven pictures
 * put on pages by a plugin's `insertElements`, six of them by the newest firmware. Every byte is
 * accounted for: a value worked out from the picture (its page, where it is, its size, its PNGs),
 * or a constant those six have in common. `readPictureElement` checks every one of them, and
 * writing what it read gives back the same bytes. What each constant means is mostly a guess; the
 * stroke records it shares its first part with are described at
 * walnut356.github.io/posts/inspecting-the-supernote-note-format.
 *
 * The layout, from the start of the element (after its length), all numbers little-endian:
 *
 *     0  12 x i32  0 0 0 0 32 32 0 <page> 0 0 5000 0       page counts from 1
 *    48  52 bytes  "bitmap", zero-padded                   the element's kind ("others" for a pen stroke)
 *   100   6 x i32  left top 0 0 right+228 bottom+228       in page pixels; 228 as in every sample
 *   124  i32       26
 *   128   2 x i32  digitizer height, width                 15819 11864 on a Nomad
 *   136  52 bytes  "superNoteNote", zero-padded
 *   188  24 bytes  1, then zeros
 *   212  u32 5, then 5 x (i32 y, i32 x)                    the rectangle's corners in digitizer units,
 *                                                          x from the right edge; the first again last
 *   256 125 bytes  constant: counts of 5 with five empty pressures and angles, five flags of 1, ...
 *   381  u32 5, then 5 x (f32 x, f32 y)                    the same corners in page pixels
 *   425  41 bytes  constant: 1, twenty bytes of 0xff, the double 1.0, nine zeros
 *   466   3 x u32  page width, page height, 2000000
 *   478  u8        0
 *   479  u32 n, then n ASCII bytes                         20 fields, each base64, joined by commas
 *   ...  u32 4, "none", u32 0, u32 3, nine zeros
 *
 * The fields: "0", "0", "2000000", "none", the rectangle ("left,top,width,height") twice, "none"
 * three times, "0", "0.0", "none", the picture as it was given (a grey PNG), the picture at the
 * rectangle's size (a grey PNG), "0.0", "0", "0", "0", "none", and an empty one after the last comma.
 */

/** The rectangle a picture is drawn in, in page pixels: left, top, width, height. */
export type Rect = [left: number, top: number, width: number, height: number]

export interface PictureElement {
  /** The page it is on, counting from 1. */
  page: number
  rect: Rect
  /** The page, in pixels. */
  screen: { width: number; height: number }
  /** The pen's digitizer, in its own units: what a stroke's points are measured in. */
  digitizer: { width: number; height: number }
  /** The picture as given, and at the rectangle's size: PNG files. The device's are 8-bit grey. */
  original: Uint8Array
  fitted: Uint8Array
}

/** The digitizers this knows, by the device's code in a notebook's header (APPLY_EQUIPMENT). */
export const DIGITIZERS: Record<string, { width: number; height: number }> = {
  // From the pen strokes and picture elements of a Nomad's own notebook (December 2026).
  N6: { width: 11864, height: 15819 },
  // From the pen strokes in fixtures/line-n5-20260016-ruler-tool.note. No picture element from a Manta has been seen.
  N5: { width: 16224, height: 21632 },
}

const KIND = 'bitmap'
const MARK = 'superNoteNote'
/** What the samples have past each corner: the right and bottom at 100 + 16 and + 20 are this much more. */
const BEYOND = 228
const hex = (s: string): Buffer => Buffer.from(s, 'hex')
const AFTER_MARK = hex('01' + '00'.repeat(23))
const AFTER_CORNERS = hex(
  '05000000' + '00'.repeat(10) + // five pressures, none
  '05000000' + '00'.repeat(20) + // five angles, none
  '05000000' + '0101010101' + // five flags, each 1
  '00'.repeat(16) + '02000000' + '00'.repeat(16) + '01000000' + '01000000' + '00'.repeat(8) + '01000000' + '01000000' + '00'.repeat(13) + '0101000000',
)
const AFTER_POINTS = hex('01000000' + 'ff'.repeat(20) + '000000000000f03f' + '00'.repeat(9))
const LAST = hex('04000000' + Buffer.from('none').toString('hex') + '00000000' + '03000000' + '00'.repeat(9))
const SCALE = 2000000

/** The fields' text, with the rectangle and the two pictures to go in. */
function fields(rect: Rect, original: string, fitted: string): string[] {
  const r = rect.join(',')
  const b = (s: string): string => Buffer.from(s, 'latin1').toString('base64')
  return [b('0'), b('0'), b(String(SCALE)), b('none'), b(r), b(r), b('none'), b('none'), b('none'), b('0'), b('0.0'), b('none'), original, fitted, b('0.0'), b('0'), b('0'), b('0'), b('none'), '']
}

/** A rectangle's corners, as the element lists them: top left, bottom left, bottom right, top right, top left. */
function corners([x, y, w, h]: Rect): [number, number][] {
  return [[x, y], [x, y + h], [x + w, y + h], [x + w, y], [x, y]]
}

/** A point on the page in the digitizer's units: y down from the top, x in from the right edge. */
function digitized([x, y]: [number, number], screen: PictureElement['screen'], digitizer: PictureElement['digitizer']): [number, number] {
  return [Math.round((y * digitizer.height) / (screen.height - 1)), digitizer.width - Math.round((x * digitizer.width) / (screen.width - 1))]
}

function check(element: Omit<PictureElement, 'original' | 'fitted'>): void {
  const { page, rect, screen } = element
  if (!Number.isInteger(page) || page < 1) throw new Error('a picture element is on a page counted from 1')
  if (!rect.every(Number.isInteger) || rect[2] < 1 || rect[3] < 1) throw new Error('a picture element needs a rectangle of whole pixels, at least one each way')
  if (rect[0] < 0 || rect[1] < 0 || rect[0] + rect[2] > screen.width || rect[1] + rect[3] > screen.height) throw new Error('a picture element has to be on the page')
}

/** The element's bytes (without the length the list puts before it). */
export function pictureElement(element: PictureElement): Uint8Array {
  check(element)
  const { page, rect, screen, digitizer } = element
  const [left, top, width, height] = rect
  const text = Buffer.from(fields(rect, Buffer.from(element.original).toString('base64'), Buffer.from(element.fitted).toString('base64')).join(','), 'latin1')
  const out = Buffer.alloc(483 + text.length + LAST.length)
  ;[0, 0, 0, 0, 32, 32, 0, page, 0, 0, 5000, 0].forEach((v, i) => out.writeInt32LE(v, i * 4))
  out.write(KIND, 48, 'latin1')
  ;[left, top, 0, 0, left + width + BEYOND, top + height + BEYOND, 26, digitizer.height, digitizer.width].forEach((v, i) => out.writeInt32LE(v, 100 + i * 4))
  out.write(MARK, 136, 'latin1')
  out.set(AFTER_MARK, 188)
  const points = corners(rect)
  out.writeUInt32LE(points.length, 212)
  points.forEach((point, i) => {
    const [y, x] = digitized(point, screen, digitizer)
    out.writeInt32LE(y, 216 + i * 8)
    out.writeInt32LE(x, 220 + i * 8)
  })
  out.set(AFTER_CORNERS, 256)
  out.writeUInt32LE(points.length, 381)
  points.forEach(([x, y], i) => { out.writeFloatLE(x, 385 + i * 8); out.writeFloatLE(y, 389 + i * 8) })
  out.set(AFTER_POINTS, 425)
  out.writeUInt32LE(screen.width, 466)
  out.writeUInt32LE(screen.height, 470)
  out.writeUInt32LE(SCALE, 474)
  out.writeUInt8(0, 478)
  out.writeUInt32LE(text.length, 479)
  out.set(text, 483)
  out.set(LAST, 483 + text.length)
  return out
}

/**
 * Reads a picture element back: its page, rectangle, screen, digitizer, and its two PNGs as bytes.
 * Anything that is not what `pictureElement` writes is an error: written again, what this reads
 * is the very bytes it was read from.
 */
export function readPictureElement(bytes: Uint8Array): PictureElement {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (b.length < 483 + LAST.length) throw new Error('too short for a picture element')
  const length = b.readUInt32LE(479)
  if (483 + length + LAST.length !== b.length) throw new Error('a picture element whose fields are not where its length says')
  const list = b.toString('latin1', 483, 483 + length).split(',')
  if (list.length !== 20) throw new Error(`a picture element with ${list.length} fields, not 20`)
  const rect = Buffer.from(list[4], 'base64').toString('latin1').split(',').map(Number) as Rect
  if (rect.length !== 4) throw new Error('a picture element with no rectangle')
  const element: PictureElement = {
    page: b.readInt32LE(28),
    rect,
    screen: { width: b.readUInt32LE(466), height: b.readUInt32LE(470) },
    digitizer: { width: b.readInt32LE(132), height: b.readInt32LE(128) },
    original: Buffer.from(list[12], 'base64'),
    fitted: Buffer.from(list[13], 'base64'),
  }
  check(element)
  if (Buffer.from(element.original).toString('base64') !== list[12] || Buffer.from(element.fitted).toString('base64') !== list[13]) {
    throw new Error('a picture element whose pictures are not plain base64')
  }
  const again = Buffer.from(pictureElement(element))
  if (!again.equals(b)) {
    let at = 0
    while (again[at] === b[at]) at++
    throw new Error(`a picture element unlike the ones seen, from byte ${at}`)
  }
  return element
}

/** A page's list of elements (what `TOTALPATH` points at, after its length): a count, then each element after its length. */
export function elementList(elements: Uint8Array[]): Uint8Array {
  const parts: Buffer[] = [Buffer.alloc(4)]
  parts[0].writeUInt32LE(elements.length)
  for (const element of elements) {
    const head = Buffer.alloc(4)
    head.writeUInt32LE(element.length)
    parts.push(head, Buffer.from(element))
  }
  return Buffer.concat(parts)
}

/** The elements in a page's list. */
export function readElementList(list: Uint8Array): Uint8Array[] {
  const view = new DataView(list.buffer, list.byteOffset, list.byteLength)
  const count = view.getUint32(0, true)
  const out: Uint8Array[] = []
  let at = 4
  for (let i = 0; i < count; i++) {
    if (at + 4 > list.length) throw new Error('a list of elements that ends early')
    const length = view.getUint32(at, true)
    if (at + 4 + length > list.length) throw new Error('a list of elements that ends early')
    out.push(list.subarray(at + 4, at + 4 + length))
    at += 4 + length
  }
  if (at !== list.length) throw new Error('a list of elements with something after its last')
  return out
}
