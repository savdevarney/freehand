/**
 * Reads a Supernote's notebooks (.note) and the marks on its PDFs (.mark): each page's picture,
 * its fingerprint and the device's handwriting recognition.
 *
 * A page is up to five layers (the main one, three more, and the background template), each a
 * run-length-encoded picture in a few greys. The picture of a page is its visible layers laid
 * over each other, in the page's own order.
 *
 * This follows supernotelib 0.7.3 (github.com/jya-dev/supernote-tool, Apache-2.0) step for step,
 * so pictures and fingerprints come out the same as they did when Freehand read pages with it.
 */
import { createHash } from 'node:crypto'
import type { Box, Heading, InkLayer, Link, MarkedPage, Notebook, NotebookPage, Reader, Tagged, Warn } from '../device.ts'
import { decodePng, gray, type Gray } from '../../ink/raster.ts'
import { SPACE, strip } from '../../ink/text.ts'
import { one, parse, rect, type Layer, type Page, type Rect, type SupernoteFile } from './format.ts'

const TRANSPARENT = 0xff
const strict = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
/** What each colour code in a layer is drawn as. Marker codes draw as their pen colour. */
const COLOURS: Record<number, number> = { 0x61: 0x00, 0x62: TRANSPARENT, 0x63: 0x9d, 0x64: 0xc9, 0x65: 0xfe, 0x66: 0x00, 0x67: 0x9d, 0x68: 0xc9 }
/** From file version 20230015 four codes moved, the old two stayed as darker greys, and any other code is its own grey. */
const COLOURS_X2: Record<number, number> = { 0x61: 0x00, 0x62: TRANSPARENT, 0x9d: 0x9d, 0xc9: 0xc9, 0x65: 0xfe, 0x66: 0x00, 0x9e: 0x9d, 0xca: 0xc9, 0x63: 0x30, 0x64: 0x50 }
const X2_FROM = 20230015
/** A plain white background is stored as one short block, whose long runs are shorter than everywhere else. */
const WHITE_STYLE_BLOCK = 0x140e

/**
 * Unpacks a layer: pairs of (colour code, length). A length under 128 is that many pixels plus
 * one; 255 is a long run; a length with its top bit set joins with the next pair when the colour
 * is the same, to make a run of up to 16,384.
 */
export function decodeRle(data: Uint8Array, width: number, height: number, x2: boolean, whiteStyle = false): Gray {
  const out = gray(width, height)
  const total = width * height
  let at = 0
  const put = (code: number, length: number): void => {
    const colour = (x2 ? COLOURS_X2 : COLOURS)[code] ?? (x2 ? code : undefined)
    if (colour === undefined) throw new Error(`a Supernote page with a colour this can't read (${code})`)
    if (at + length <= total) out.data.fill(colour, at, at + length)
    at += length
  }
  let held: [code: number, length: number] | undefined
  for (let i = 0; i + 1 < data.length; i += 2) {
    const code = data[i], length = data[i + 1]
    if (held) {
      const [heldCode, heldLength] = held
      held = undefined
      if (code === heldCode) {
        put(code, 1 + length + (((heldLength & 0x7f) + 1) << 7))
        continue
      }
      put(heldCode, ((heldLength & 0x7f) + 1) << 7)
    }
    if (length === 0xff) put(code, whiteStyle ? 0x400 : 0x4000)
    else if (length & 0x80) held = [code, length]
    else put(code, length + 1)
  }
  if (held) { // a held run at the very end: the longest that still fits
    for (let i = 7; i >= 0; i--) {
      const length = ((held[1] & 0x7f) + 1) << i
      if (length <= total - at) { put(held[0], length); break }
    }
  }
  if (at !== total) throw new Error(`a damaged Supernote page: ${at} pixels where ${total} were expected`)
  return out
}

/**
 * A background the writer supplied is a PNG. Its brightness, with see-through parts as paper:
 * the arithmetic is Pillow's, which supernotelib draws with, so the result is the same to the pixel.
 */
function background(content: Uint8Array, width: number, height: number): Gray {
  const png = decodePng(content)
  if (png.width !== width || png.height !== height) throw new Error(`a page background of the wrong size (${png.width} x ${png.height})`)
  const out = gray(width, height)
  const over = (value: number, alpha: number): number => { // the value laid over near-white, by its alpha
    const t = 0xfe * (255 - alpha) + value * alpha + 128
    return ((t >> 8) + t) >> 8
  }
  for (let i = 0; i < out.data.length; i++) {
    const [r, g, b, alpha] = png.data.subarray(i * 4, i * 4 + 4)
    out.data[i] = (over(r, alpha) * 19595 + over(g, alpha) * 38470 + over(b, alpha) * 7471 + 0x8000) >> 16
  }
  return out
}

/** Each layer's name. Some files call the background MAINLAYER too: the second one is the background. */
function names(page: Page): (string | undefined)[] {
  let main = false
  return page.layers.map((layer) => {
    const name = one(layer.params.LAYERNAME)
    if (name !== 'MAINLAYER') return name
    if (main) return 'BGLAYER'
    main = true
    return name
  })
}

/** Which layers are showing. A notebook page says; on a PDF, only the layers that hold marks are. */
function visible(page: Page, layerNames: (string | undefined)[]): Record<string, boolean> {
  const info = one(page.params.LAYERINFO)
  const showing: Record<string, boolean> = {}
  if (info === undefined || info === 'none') {
    page.layers.forEach((layer, i) => { showing[String(layerNames[i])] = one(layer.params.LAYERTYPE) === 'MARK' })
    return showing
  }
  const text = info.replaceAll('#', ':') // stored with # for :, since : ends a key in the block
  let list: { isBackgroundLayer?: boolean; layerId?: number; isVisible?: boolean }[]
  try { list = JSON.parse(text) } catch { list = JSON.parse(Buffer.from(text, 'base64').toString('utf8')) }
  for (const layer of list) {
    const name = layer.isBackgroundLayer ? 'BGLAYER' : layer.layerId === 0 ? 'MAINLAYER' : `LAYER${layer.layerId}`
    showing[name] = Boolean(layer.isVisible)
  }
  showing.MAINLAYER ??= true
  return showing
}

/** A page's layers, drawn: each one's picture by name, which are showing, and the order from the top down. */
interface Drawn { width: number; height: number; layers: Record<string, Gray>; showing: Record<string, boolean>; order: string[] }

function draw(file: SupernoteFile, page: Page): Drawn {
  const sideways = ['1090', '1270'].includes(one(page.params.ORIENTATION) ?? '1000')
  const [width, height] = sideways ? [file.height, file.width] : [file.width, file.height]
  const style = one(page.params.PAGESTYLE)
  const layerNames = names(page)
  const layers: Record<string, Gray> = {}
  page.layers.forEach((layer: Layer, i) => {
    const name = layerNames[i]
    if (!layer.content || name === undefined) return
    if (name === 'BGLAYER' && style?.startsWith('user_')) {
      layers[name] = background(layer.content, file.width, file.height)
      return
    }
    const protocol = one(layer.params.LAYERPROTOCOL) ?? 'RATTA_RLE' // the only one devices have written since 2020
    if (protocol !== 'RATTA_RLE') throw new Error(`a Supernote page stored in a way this can't read (${protocol})`)
    const whiteStyle = name === 'BGLAYER' && style === 'style_white' && layer.content.length === WHITE_STYLE_BLOCK
    layers[name] = decodeRle(layer.content, width, height, file.version >= X2_FROM, whiteStyle)
  })
  return { width, height, layers, showing: visible(page, layerNames), order: one(page.params.LAYERSEQ)?.split(',') ?? [] }
}

/** The layers that pass `wanted`, laid over each other on white, the top one last. */
function compose(drawn: Drawn, wanted: (name: string) => boolean): Gray {
  const out = gray(drawn.width, drawn.height)
  for (const name of [...drawn.order].reverse()) { // the order lists the top layer first
    const layer = drawn.layers[name]
    if (!layer || !wanted(name)) continue
    if (layer.data.length !== out.data.length) throw new Error('a Supernote page whose layers are different sizes')
    for (let i = 0; i < out.data.length; i++) if (layer.data[i] !== TRANSPARENT) out.data[i] = layer.data[i]
  }
  return out
}

/** The page as the writer sees it: every layer that is showing, the template included. */
function picture(file: SupernoteFile, page: Page): Gray {
  const drawn = draw(file, page)
  return compose(drawn, (name) => drawn.showing[name])
}

/** The same without the template. */
function ink(file: SupernoteFile, page: Page): Gray {
  const drawn = draw(file, page)
  return compose(drawn, (name) => name !== 'BGLAYER' && drawn.showing[name])
}

/** The names the writer sees for a page's layers, where the page records them. */
function shownNames(page: Page): Record<string, string> {
  const found: Record<string, string> = {}
  try {
    const info = one(page.params.LAYERINFO)
    if (info === undefined || info === 'none') return found
    const text = info.replaceAll('#', ':')
    let list: { isBackgroundLayer?: boolean; layerId?: number; name?: string }[]
    try { list = JSON.parse(text) } catch { list = JSON.parse(Buffer.from(text, 'base64').toString('utf8')) }
    for (const layer of list) {
      if (layer.isBackgroundLayer || !layer.name) continue
      found[layer.layerId === 0 ? 'MAINLAYER' : `LAYER${layer.layerId}`] = layer.name
    }
  } catch { /* names are extra */ }
  return found
}

/** The writing layers from the top down, each by itself. */
function inkLayers(file: SupernoteFile, page: Page): InkLayer[] {
  const drawn = draw(file, page)
  const shown = shownNames(page)
  return drawn.order.filter((name) => name !== 'BGLAYER' && drawn.layers[name]).map((name): InkLayer => ({
    name: shown[name] ?? (name === 'MAINLAYER' ? 'Main layer' : `Layer ${name.slice(5)}`),
    showing: Boolean(drawn.showing[name]),
    picture: () => compose(drawn, (n) => n === name),
  }))
}

/** A stored rectangle as a box on the page's picture, kept inside it. */
function box(stored: Rect | undefined, file: SupernoteFile): Box | undefined {
  if (!stored) return undefined
  const [left, top, width, height] = stored
  const edge = Math.max(file.width, file.height) // a page can be on its side
  const within = (n: number): number => Math.min(Math.max(Math.round(n), 0), edge)
  return [within(left), within(top), within(left + width), within(top + height)]
}

/** What a link's record says, as one of: a page, a file, a web address. Links that arrive here from elsewhere are left out. */
function link(file: SupernoteFile, params: Record<string, string | string[]>): Link | undefined {
  if (one(params.LINKINOUT) !== '0') return undefined
  const at = box(rect(params.LINKRECT), file)
  const none = (value: string | undefined): string | undefined => (value && value !== 'none' ? value : undefined)
  let target = ''
  try { target = strict.decode(Buffer.from(one(params.LINKFILE) ?? '', 'base64')) } catch { target = '' }
  const type = one(params.LINKTYPE)
  if (type === '4') return target ? { box: at, url: target } : undefined
  if (type === '0') {
    const page = none(one(params.PAGEID))
    if (!page) return undefined
    const notebook = none(one(params.LINKFILEID))
    return { box: at, page, ...(notebook && notebook !== one(file.header.FILE_ID) ? { notebook } : {}) }
  }
  if (type === '1') return target ? { box: at, file: target } : undefined
  return undefined
}

const WORD = '[\\p{L}\\p{N}_]'

/**
 * The device's handwriting recognition of a page: its lines of text from top to bottom, joined
 * into paragraphs, with the spaces around punctuation put right.
 */
function recognition(file: SupernoteFile, page: Page): string {
  try {
    if (one(file.header.FILE_RECOGN_TYPE) !== '1' || Number(one(page.params.RECOGNSTATUS)) !== 1 || !page.recognition) return ''
    const stored = JSON.parse(strict.decode(Buffer.from(Buffer.from(page.recognition).toString('latin1'), 'base64'))) as {
      elements: { type?: string; label?: string; words?: { 'bounding-box'?: { y?: number } }[] }[]
    }
    const lines = stored.elements.filter((e) => e.type === 'Text' && e.label).map((e) => ({
      label: e.label as string,
      y: (e.words ?? []).find((w) => w['bounding-box'])?.['bounding-box']?.y ?? 0,
    }))
    lines.sort((a, b) => a.y - b.y)
    const text = lines.map((line, i) => (i === 0 ? '' : line.y - lines[i - 1].y > 3 ? '\n' : ' ') + line.label).join('')
    return text.split('\n').map((line) => strip(line
      .replace(/ +([,.)!?;:\]])/g, '$1')
      .replace(/([[(]) +/g, '$1')
      .replace(new RegExp(`"${SPACE}+(${WORD})`, 'gu'), '"$1')
      .replace(new RegExp(`(${WORD})${SPACE}+"`, 'gu'), '$1"')
      .replace(new RegExp(`(${WORD})"(${WORD})`, 'gu'), '$1 "$2')
      .replace(/ {2,}/g, ' '))).filter(Boolean).join('\n')
  } catch {
    return '' // recognition is a hint: a page without a readable one still has its picture
  }
}

/** A fingerprint of the ink: every layer's stored bytes, hashed. */
function fingerprint(page: Page): string {
  const hash = createHash('sha256')
  for (const layer of page.layers) if (layer.content?.length) hash.update(layer.content)
  return hash.digest('hex').slice(0, 16)
}

/** Titles are stored as pictures of the handwriting; their bytes, read as text, only say whether a title changed. */
const loose = new TextDecoder('utf-8', { ignoreBOM: true })

/** Says, once, that a file is newer than this knows and was read the same way. */
function newer(file: SupernoteFile, warn: Warn): void {
  if (file.readAs) warn(`written by a newer Supernote (file version ${file.version}) than this Freehand knows (${file.readAs}): read the same way. If a page looks wrong, update Freehand.`)
}

export function readNotebook(bytes: Uint8Array, warn: Warn = console.error): Notebook {
  const file = parse(bytes)
  newer(file, warn)
  const pages = file.pages.map((page, i): NotebookPage => {
    const id = one(page.params.PAGEID) || undefined
    const day = /^P(\d{4})(\d{2})(\d{2})/.exec(id ?? '') // a page id starts with P and when it was made
    const headings = file.titles.filter((t) => t.page === i)
      .flatMap((t): Heading[] => { const at = box(t.rect, file); return at ? [{ level: t.level, box: at }] : [] })
      .sort((a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0])
    const tagged = file.keywords.filter((k) => k.page === i)
      .flatMap((k): Tagged[] => { const at = box(k.rect, file); return at && strip(k.text) ? [{ keyword: strip(k.text), box: at }] : [] })
    return {
      id,
      created: day ? `${day[1]}-${day[2]}-${day[3]}` : undefined,
      keywords: file.keywords.filter((k) => k.page === i).map((k) => strip(k.text)),
      titles: file.titles.filter((t) => t.page === i).map((t) => strip(t.content ? loose.decode(t.content) : '')),
      headings,
      tagged,
      links: file.links.filter((l) => l.page === i).flatMap((l) => link(file, l.params) ?? []),
      fingerprint: () => fingerprint(page),
      picture: () => picture(file, page),
      ink: () => ink(file, page),
      layers: () => inkLayers(file, page),
      recognition: () => recognition(file, page),
    }
  })
  return { id: one(file.header.FILE_ID) || undefined, pages }
}

export function readMarks(bytes: Uint8Array, warn: Warn = console.error): MarkedPage[] {
  const file = parse(bytes)
  newer(file, warn)
  // The footer has one PAGE<n> key for each PDF page with marks, n being the PDF's page number.
  const numbers = Object.keys(file.footer).map((k) => /^PAGE(\d+)$/.exec(k)?.[1]).filter((n) => n !== undefined).map(Number)
  if (numbers.length !== file.pages.length) throw new Error("can't tell which PDF page each marked page belongs to")
  return file.pages.map((page, i): MarkedPage => ({
    page: numbers[i],
    picture: () => picture(file, page),
    recognition: () => recognition(file, page),
  }))
}

/** Page values that say how a page is stored, never what is on it. Addresses become "there" or "none". */
const PAGE_FACTS = ['PAGESTYLE', 'LAYERSEQ', 'ORIENTATION', 'RECOGNSTATUS', 'RECOGNTYPE', 'RECOGNFILESTATUS', 'RECOGNLANGUAGE', 'THUMBNAILTYPE', 'LAYERSWITCH', 'DISABLE']
const PAGE_ADDRESSES = ['TOTALPATH', 'RECOGNTEXT', 'RECOGNFILE', 'EXTERNALLINKINFO', 'IDTABLE', 'PAGETEXTBOX']
/** Header values that describe the device and the file. FILE_ID is left out: it names the notebook. */
const HEADER_FACTS = ['MODULE_LABEL', 'FILE_TYPE', 'APPLY_EQUIPMENT', 'DEVICE_DPI', 'SOFT_DPI', 'FILE_PARSE_TYPE', 'RATTA_ETMD', 'APP_VERSION', 'FILE_RECOGN_TYPE', 'FILE_RECOGN_LANGUAGE', 'STYLEUSAGETYPE', 'HORIZONTAL_CHECK', 'IS_OLD_APPLY_EQUIPMENT', 'ANTIALIASING_CONVERT']

/**
 * A file's structure, for a bug report: its version and device, and for each page how it is
 * stored and how big each part is. No ink, no recognition, no keyword, no link target and no id.
 */
export function inspect(bytes: Uint8Array): unknown {
  const file = parse(bytes)
  const facts = (params: Record<string, string | string[]>, keys: string[]): Record<string, string> =>
    Object.fromEntries(keys.flatMap((k) => { const v = one(params[k]); return v === undefined ? [] : [[k, v]] }))
  const count = (list: { page: number }[], i: number): number => list.filter((x) => x.page === i).length
  return {
    bytes: bytes.length,
    version: file.version,
    ...(file.readAs ? { read_as: file.readAs } : {}),
    screen: [file.width, file.height],
    header: { ...facts(file.header, HEADER_FACTS), other_keys: Object.keys(file.header).filter((k) => !HEADER_FACTS.includes(k)).sort() },
    footer_keys: [...new Set(Object.keys(file.footer).map((k) => k.replace(/\d+$/, '#')))],
    pages: file.pages.map((page, i) => {
      let readable: true | string = true
      try { picture(file, page) } catch (e) { readable = (e as Error).message }
      return {
        page: i + 1,
        ...facts(page.params, PAGE_FACTS),
        ...Object.fromEntries(PAGE_ADDRESSES.flatMap((k) => { const v = one(page.params[k]); return v === undefined ? [] : [[k, v === '0' ? 'none' : 'there']] })),
        has_id: Boolean(one(page.params.PAGEID)),
        layers: page.layers.flatMap((layer, n) => {
          const key = names(page)[n]
          return key === undefined ? [] : [{ key, type: one(layer.params.LAYERTYPE) ?? null, protocol: one(layer.params.LAYERPROTOCOL) ?? null, bytes: layer.content?.length ?? 0 }]
        }),
        recognition_bytes: page.recognition?.length ?? 0,
        keywords: count(file.keywords, i),
        titles: count(file.titles, i),
        links: count(file.links, i),
        other_keys: Object.keys(page.params).filter((k) => ![...PAGE_FACTS, ...PAGE_ADDRESSES, 'PAGEID', 'LAYERINFO', 'PAGESTYLEMD5', 'MAINLAYER', 'LAYER1', 'LAYER2', 'LAYER3', 'BGLAYER'].includes(k)).sort(),
        readable,
      }
    }),
  }
}

/** A Supernote's notebook and its marks are each one file. */
export const supernote: Reader = {
  notebook: (document, warn) => readNotebook(document.read(document.files()[0]), warn),
  marks: (document, warn) => readMarks(document.read(document.files()[0]), warn),
}
