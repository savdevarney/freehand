/**
 * Writes a Supernote notebook (.note): new pages, each with a picture on it, laid out byte for
 * byte the way the device lays out its own files.
 *
 * Experimental. Ratta doesn't publish the format, and a file only counts as right once a device has
 * opened it. So this file only ever makes a new notebook (add.ts adds pages to one the device
 * wrote, and changes nothing the device wrote to do it), and every device pattern below says which real file it was taken from and whether a device has opened
 * what it makes.
 *
 * The layout follows supernotelib 0.7.3's `reconstruct` (github.com/jya-dev/supernote-tool,
 * Apache-2.0) and the files in `fixtures/`: the type and version, the header, each template's
 * picture, then for each page its layers' pictures, their records and the page's record, then the
 * footer, the word `tail`, and the footer's address.
 */
import { createHash, randomBytes } from 'node:crypto'
import { encodePng, type Gray } from '../../ink/raster.ts'
import { DIGITIZERS, elementList, pictureElement, type Rect } from './element.ts'
import { one, parse } from './format.ts'

/** What a device writes at the top of its own notebooks, and so what a notebook for it starts with. */
export interface Pattern {
  /** The device's name here. */
  name: string
  /** The file version, the last eight characters of the file's signature. */
  version: string
  /** The screen, in pixels. */
  width: number
  height: number
  /** The header, in the device's order. FILE_ID and the two FINALOPERATION values are set per file. */
  header: [key: string, value: string][]
  /** The name of the device's plain white template. */
  white: string
  /** Whether the footer says the notebook has no cover (`COVER_0`), as some devices' files do. */
  cover: boolean
  /** Where this came from, and whether a device has opened a notebook made from it. */
  from: string
  /** The pen's digitizer, which a picture element is measured in. Unknown: no picture elements. */
  digitizer?: { width: number; height: number }
}

const HEADER_TAIL: [string, string][] = [
  ['FILE_RECOGN_TYPE', '0'], ['FILE_RECOGN_LANGUAGE', 'none'],
]

/** The devices this can write for. Add one from a notebook the device wrote: `patternFrom`. */
export const PATTERNS: Record<string, Pattern> = {
  nomad: {
    name: 'nomad', version: '20260016', width: 1404, height: 1872, white: 'style_white', cover: false, digitizer: DIGITIZERS.N6,
    header: [
      ['FILE_TYPE', 'NOTE'], ['APPLY_EQUIPMENT', 'N6'], ['FINALOPERATION_PAGE', '1'], ['FINALOPERATION_LAYER', '1'],
      ['DEVICE_DPI', '0'], ['SOFT_DPI', '0'], ['FILE_PARSE_TYPE', '0'], ['RATTA_ETMD', '0'], ['FILE_ID', ''],
      ...HEADER_TAIL, ['HORIZONTAL_CHECK', '0'], ['IS_OLD_APPLY_EQUIPMENT', '1'], ['ANTIALIASING_CONVERT', '2'],
    ],
    from: 'a notebook written by a Nomad (A6 X2) in December 2026; a Nomad opened a notebook made from it on 2026-12-05 (README: what a device has shown)',
  },
  manta: {
    name: 'manta', version: '20260016', width: 1920, height: 2560, white: 'style_white_a5x2', cover: true, digitizer: DIGITIZERS.N5,
    header: [
      ['MODULE_LABEL', 'none'], ['FILE_TYPE', 'NOTE'], ['APPLY_EQUIPMENT', 'N5'], ['FINALOPERATION_PAGE', '1'], ['FINALOPERATION_LAYER', '1'],
      ['DEVICE_DPI', '0'], ['SOFT_DPI', '0'], ['FILE_PARSE_TYPE', '0'], ['RATTA_ETMD', '0'], ['APP_VERSION', '0'], ['FILE_ID', ''],
      ...HEADER_TAIL, ['PDFSTYLE', 'none'], ['PDFSTYLEMD5', '0'], ['STYLEUSAGETYPE', '0'], ['HIGHLIGHTINFO', '0'],
      ['HORIZONTAL_CHECK', '0'], ['IS_OLD_APPLY_EQUIPMENT', '1'], ['ANTIALIASING_CONVERT', '2'],
    ],
    from: 'fixtures/line-n5-20260016-ruler-tool.note, written by a Manta (A5 X2); not yet opened on a device',
  },
  a6x: {
    name: 'a6x', version: '20230015', width: 1404, height: 1872, white: 'style_white', cover: true,
    header: [
      ['MODULE_LABEL', 'SNFILE_FEATURE'], ['FILE_TYPE', 'NOTE'], ['APPLY_EQUIPMENT', 'A6X'], ['FINALOPERATION_PAGE', '1'], ['FINALOPERATION_LAYER', '1'],
      ['DEVICE_DPI', '0'], ['SOFT_DPI', '0'], ['FILE_PARSE_TYPE', '0'], ['RATTA_ETMD', '0'], ['APP_VERSION', '0'], ['FILE_ID', ''],
      ...HEADER_TAIL, ['PDFSTYLE', 'none'], ['PDFSTYLEMD5', '0'], ['STYLEUSAGETYPE', '0'], ['HIGHLIGHTINFO', '0'],
      ['HORIZONTAL_CHECK', '0'], ['IS_OLD_APPLY_EQUIPMENT', '0'], ['ANTIALIASING_CONVERT', '2'],
    ],
    from: 'fixtures/blank-a6x-3.26.40-two-pages.note, written by an A6 X; not yet opened on a device',
  },
}

/** The oldest file version with the grey codes this writes. */
export const GREYS_FROM = '20230015'

/**
 * The pattern of a notebook a device wrote: its version, screen and header. The surest way to
 * write for a device this has no pattern for, or one whose software has moved on.
 */
export function patternFrom(notebook: Uint8Array, name = 'like'): Pattern {
  const file = parse(notebook)
  const version = String(file.version)
  if (version < GREYS_FROM) throw new Error(`a notebook in an older format (${version}) than this can write: make a new one on the device and use that`)
  const header = Object.entries(file.header).map(([k, v]): [string, string] => [k, [v].flat().at(-1) ?? ''])
  if (!header.some(([k]) => k === 'FILE_ID')) header.push(['FILE_ID', ''])
  const whites = file.pages.map((p) => one(p.params.PAGESTYLE)).filter((s) => s?.startsWith('style_white'))
  const equipment = one(file.header.APPLY_EQUIPMENT) ?? ''
  const digitizer = digitizerOf(notebook, file) ?? (Object.hasOwn(DIGITIZERS, equipment) ? DIGITIZERS[equipment] : undefined)
  return {
    name, version, width: file.width, height: file.height, header,
    white: whites[0] ?? (equipment === 'N5' ? 'style_white_a5x2' : 'style_white'),
    cover: Object.keys(file.footer).some((k) => k.startsWith('COVER_')),
    from: 'a notebook from the device',
    ...(digitizer ? { digitizer } : {}),
  }
}

/** The digitizer a notebook's own pen strokes are measured in: every element says it, after its rectangle. */
function digitizerOf(notebook: Uint8Array, file: ReturnType<typeof parse>): { width: number; height: number } | undefined {
  const view = new DataView(notebook.buffer, notebook.byteOffset, notebook.byteLength)
  for (const page of file.pages) {
    const at = Number(one(page.params.TOTALPATH))
    if (!Number.isInteger(at) || at <= 0 || at + 8 > notebook.length || view.getUint32(at + 4, true) === 0) continue
    const element = at + 12 // past the list's length, its count and the first element's length
    if (element + 149 > notebook.length || Buffer.from(notebook.subarray(element + 136, element + 149)).toString('latin1') !== 'superNoteNote') continue
    const [height, width] = [view.getInt32(element + 128, true), view.getInt32(element + 132, true)]
    if (width > 0 && height > 0) return { width, height }
  }
  return undefined
}

const BLACK = 0x61, CLEAR = 0x62

/**
 * The code a layer stores for a grey. Paper is see-through, so what is under the layer shows;
 * black is the pen's black; anything between is one of the fifteen greys the device itself
 * writes at the edges of its strokes (0x0f, 0x1f ... 0xef), each of which is drawn as its own value.
 */
export function greyCode(value: number): number {
  if (value >= 0xf0) return CLEAR
  if (value < 0x08) return BLACK
  return (value & 0xf0) | 0x0f
}

/** The grey a page shows for each value, once stored: what `greyCode` keeps of it. */
export function storedGrey(value: number): number {
  const code = greyCode(value)
  return code === CLEAR ? 0xff : code === BLACK ? 0 : code
}

/**
 * Packs a picture as a layer: runs of one code. A run of up to 128 is (code, length - 1); a run of
 * 16,384 is (code, 0xff); anything between is two pairs, the first holding the count of 128s with
 * its top bit set. The same choices the device makes: a blank page packs to the device's own bytes.
 *
 * Paper stays see-through even inside an image. Storing an image's white as the device's white
 * ink (0x65) was tried: a Nomad still shows a template's dots through it, so it only made what is
 * read here differ from what the device shows.
 */
export function encodeRle(picture: Gray): Uint8Array {
  const out: number[] = []
  const { data } = picture
  for (let i = 0; i < data.length;) {
    const code = greyCode(data[i])
    let run = 1
    while (i + run < data.length && greyCode(data[i + run]) === code) run++
    i += run
    for (; run >= 0x4000; run -= 0x4000) out.push(code, 0xff)
    if (run > 128) out.push(code, 0x80 | (((run - 1) >> 7) - 1), code, (run - 1) & 0x7f)
    else if (run > 0) out.push(code, run - 1)
  }
  return Uint8Array.from(out)
}

/** Where a page's picture goes. */
export type Where =
  /** On a layer of its own, over the page's template, which shows through its white. It can be hidden. */
  | 'layer'
  /** On the main layer, with the pen's ink. */
  | 'ink'
  /** As the page's template, in place of the one it would have had. */
  | 'template'
  /**
   * As a picture element, the way the device keeps a picture it was given: on the main layer, and
   * in the page's list of elements, from which the device draws the page again whenever it
   * rewrites it. A picture only painted into a layer is wiped then (element.ts).
   */
  | 'element'

/** Where a picture goes when nothing says, for this device: a picture element if this can write one, else its own layer. */
export function placedFor(pattern: Pattern): Where {
  return pattern.digitizer ? 'element' : 'layer'
}

/** A page's template, as a notebook already has it: what a new page beside it takes for its own. */
export interface Background {
  /** The template's name (`PAGESTYLE`), and its `PAGESTYLEMD5`. */
  style: string
  md5: string
  /** The background layer's record, the device's own bytes: it says where the template's picture is. */
  record: Uint8Array
}

export interface NewPage {
  /** The picture, the size of the device's screen: dark on white. Leave out for a blank page. */
  picture?: Gray
  where?: Where
  /**
   * For a picture element: where the image is on the page, and the image as it was given. Left
   * out, the element is the part of the picture that isn't white.
   */
  element?: { rect: Rect; original: Gray }
  /** The template the page has, when not plain white. A picture placed as the template replaces it. */
  background?: Background
}

export interface WriteOptions {
  pattern: Pattern
  /** When the notebook is made: its id and its pages' ids start with this. */
  now?: Date
  /** Twelve letters and digits, for the end of an id. */
  random?: () => string
}

export const block = (pairs: [string, string | number][]): Uint8Array => Buffer.from(pairs.map(([k, v]) => `<${k}:${v}>`).join(''), 'utf8')

/** An id as the device makes them: a letter, the time to the microsecond, and twelve letters and digits. */
function id(letter: string, now: Date, sequence: number, random: () => string): string {
  const p = (n: number, width = 2): string => String(n).padStart(width, '0')
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`
  return `${letter}${stamp}${p(now.getMilliseconds(), 3)}${p(sequence % 1000, 3)}${random()}`
}

export function letters(): string {
  const set = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  // Bytes from 248 up would favour the first letters, so they are skipped: each letter is as likely.
  const out: string[] = []
  while (out.length < 12) for (const b of randomBytes(16)) if (b < 248 && out.length < 12) out.push(set[b % set.length])
  return out.join('')
}

/** A page's layers as the device lists them for its layers panel. `own` says the page has a Layer 1. */
function layerInfo(own: boolean): string {
  const layer = (layerId: number, name: string, extra: Record<string, boolean>): Record<string, unknown> =>
    ({ layerId, name, isBackgroundLayer: false, isAllowAdd: false, isCurrentLayer: false, isVisible: true, isDeleted: true, isAllowUp: false, isAllowDown: false, ...extra })
  return JSON.stringify([
    layer(3, 'Layer 3', {}), layer(2, 'Layer 2', {}), layer(1, 'Layer 1', own ? { isDeleted: false } : {}),
    layer(0, 'Main Layer', { isCurrentLayer: true, isDeleted: false }),
    layer(-1, 'Background Layer', { isBackgroundLayer: true, isAllowAdd: true, isDeleted: false }),
  ]).replaceAll(':', '#') // a colon ends a key in a record, so the device stores # for it
}

/** Writes a notebook with these pages, and returns the file. */
export function writeNotebook(pages: NewPage[], options: WriteOptions): Uint8Array {
  const { pattern } = options
  if (!pages.length) throw new Error('a notebook needs at least one page')
  if (pages.length > 9999) throw new Error('a notebook holds at most 9,999 pages')
  if (pattern.version < GREYS_FROM) throw new Error(`a file version (${pattern.version}) older than this can write`)
  const now = options.now ?? new Date()
  const random = options.random ?? letters
  fits(pages, pattern)

  const head = Buffer.from(`noteSN_FILE_VER_${pattern.version}`, 'latin1')
  const blocks = new Blocks(head.length)
  const header = blocks.add(block(pattern.header.map(([k, v]): [string, string] =>
    [k, k === 'FILE_ID' ? id('F', now, 0, random) : k === 'FINALOPERATION_PAGE' || k === 'FINALOPERATION_LAYER' ? '1' : v])))
  const styles = new Map<string, number>()
  const pageAddresses = putPages(blocks, pages, pattern, styles, now, random)
  const footer = blocks.add(block([
    ...pageAddresses.map((address, i): [string, number] => [`PAGE${i + 1}`, address]),
    ...(pattern.cover ? [['COVER_0', 0] as [string, number]] : []),
    ['DIRTY', 0], ['FILE_FEATURE', header],
    ...[...styles].map(([name, address]): [string, number] => [`STYLE_${name}`, address]),
  ]))
  const file = Buffer.concat([head, ...blocks.parts, ending('tail', footer)])
  parse(file) // what was written reads back: a mistake here is a mistake in this code, not in what was asked
  return file
}

/** Blocks written one after another from an address, and where each one landed. */
export class Blocks {
  parts: Uint8Array[] = []
  /** Where the next block goes. */
  length: number
  constructor(from: number) { this.length = from }
  /** Appends a block (its length, then its bytes) and returns its address. */
  add(bytes: Uint8Array): number {
    const address = this.length
    const head = Buffer.alloc(4)
    head.writeUInt32LE(bytes.length)
    this.parts.push(head, bytes)
    this.length += 4 + bytes.length
    return address
  }
}

/** What ends a file: the word before the footer's address, when the device writes one, and the address. */
export function ending(word: string, footer: number): Uint8Array {
  const end = Buffer.alloc(word.length + 4)
  end.write(word, 'latin1')
  end.writeUInt32LE(footer, word.length)
  return end
}

/** The pictures' sizes against the screen's: a page that doesn't fit is a mistake in what was asked. */
export function fits(pages: NewPage[], pattern: Pattern): void {
  for (const [i, page] of pages.entries()) {
    if (page.picture && (page.where ?? placedFor(pattern)) === 'element' && !pattern.digitizer) {
      throw new Error(`page ${i + 1}: a picture element needs the pen's digitizer, which isn't known for the ${pattern.name}. Put the picture on a layer instead`)
    }
    if (page.picture && (page.picture.width !== pattern.width || page.picture.height !== pattern.height)) {
      throw new Error(`page ${i + 1}'s picture is ${page.picture.width} x ${page.picture.height}, and the ${pattern.name}'s screen is ${pattern.width} x ${pattern.height}`)
    }
  }
}

/**
 * Writes pages as blocks, and returns each page's address. `styles` is the templates the file
 * already has, by name; a template a page needs and the file lacks is written and added to it:
 * plain white, and one for each picture that is a page's template, each stored once. A page given
 * a `background` uses that template where it already is in the file, and nothing is written for it.
 */
export function putPages(blocks: Blocks, pages: NewPage[], pattern: Pattern, styles: Map<string, number>, now: Date, random: () => string, first = 1): number[] {
  const blank = encodeRle({ width: pattern.width, height: pattern.height, data: new Uint8Array(pattern.width * pattern.height).fill(0xff) })
  const style = (name: string, content: Uint8Array): number => {
    const had = styles.get(name)
    if (had !== undefined) return had
    const address = blocks.add(content)
    styles.set(name, address)
    return address
  }
  const layerRecord = (name: string, bitmap: number): Uint8Array =>
    block([['LAYERTYPE', 'NOTE'], ['LAYERPROTOCOL', 'RATTA_RLE'], ['LAYERNAME', name], ['LAYERPATH', 0], ['LAYERBITMAP', bitmap], ['LAYERVECTORGRAPH', 0], ['LAYERRECOGN', 0]])

  // Templates come first, before the pages that use them, as the device has them.
  const templates = pages.map((page): Background => {
    if (page.picture && (page.where ?? placedFor(pattern)) === 'template') {
      const content = encodeRle(page.picture)
      // Not `user_`: that prefix says the template is stored as a PNG. The name only has to be this picture's own.
      const name = `style_freehand_${createHash('sha256').update(content).digest('hex').slice(0, 12)}`
      return { style: name, md5: '0', record: layerRecord('BGLAYER', style(name, content)) }
    }
    return page.background ?? { style: pattern.white, md5: '0', record: layerRecord('BGLAYER', style(pattern.white, blank)) }
  })

  return pages.map((page, i) => {
    const where = page.where ?? placedFor(pattern)
    const picture = page.picture && where !== 'template' ? encodeRle(page.picture) : undefined
    const main = blocks.add(layerRecord('MAINLAYER', blocks.add(picture && (where === 'ink' || where === 'element') ? picture : blank)))
    const layer1 = picture && where === 'layer' ? blocks.add(layerRecord('LAYER1', blocks.add(picture))) : 0
    const background = blocks.add(templates[i].record)
    const elements = page.picture && where === 'element' ? blocks.add(elementList([elementOf(page.picture, page.element, first + i, pattern)])) : 0
    return blocks.add(block([
      ['PAGESTYLE', templates[i].style], ['PAGESTYLEMD5', templates[i].md5], ['LAYERINFO', layerInfo(layer1 !== 0)],
      ['LAYERSEQ', layer1 ? 'MAINLAYER,LAYER1,BGLAYER' : 'MAINLAYER,BGLAYER'],
      ['MAINLAYER', main], ['LAYER1', layer1], ['LAYER2', 0], ['LAYER3', 0], ['BGLAYER', background],
      ['TOTALPATH', elements], ['THUMBNAILTYPE', 0], ['RECOGNSTATUS', 0], ['RECOGNTEXT', 0], ['RECOGNFILE', 0],
      ['PAGEID', id('P', now, i + 1, random)], ['RECOGNTYPE', 0], ['RECOGNFILESTATUS', 0], ['RECOGNLANGUAGE', 'none'],
      ['EXTERNALLINKINFO', 0], ['IDTABLE', 0], ['ORIENTATION', 1000], ['PAGETEXTBOX', 0], ['DISABLE', 'none'],
    ]))
  })
}

/** A page's picture as a picture element: the image's rectangle, and the image as given and as drawn, as grey PNGs. */
function elementOf(picture: Gray, given: NewPage['element'], page: number, pattern: Pattern): Uint8Array {
  const rect = given?.rect ?? inked(picture)
  const [x, y, w, h] = rect
  const fitted: Gray = { width: w, height: h, data: new Uint8Array(w * h) }
  for (let row = 0; row < h; row++) fitted.data.set(picture.data.subarray((y + row) * picture.width + x, (y + row) * picture.width + x + w), row * w)
  const digitizer = pattern.digitizer
  if (!digitizer) throw new Error(`a picture element needs the pen's digitizer, which isn't known for the ${pattern.name}`)
  return pictureElement({
    page, rect, digitizer, screen: { width: pattern.width, height: pattern.height },
    original: encodePng(given?.original ?? fitted), fitted: encodePng(fitted),
  })
}

/** The smallest rectangle holding everything in a picture that isn't white; the whole picture when it is all white. */
function inked(picture: Gray): Rect {
  let [x0, y0, x1, y1] = [picture.width, picture.height, -1, -1]
  for (let y = 0; y < picture.height; y++) {
    for (let x = 0; x < picture.width; x++) {
      if (greyCode(picture.data[y * picture.width + x]) === CLEAR) continue
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
  }
  return x1 < 0 ? [0, 0, picture.width, picture.height] : [x0, y0, x1 - x0 + 1, y1 - y0 + 1]
}
