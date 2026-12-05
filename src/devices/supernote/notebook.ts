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
import type { MarkedPage, Notebook, NotebookPage, Reader } from '../device.ts'
import { decodePng, gray, type Gray } from '../../ink/raster.ts'
import { SPACE, strip } from '../../ink/text.ts'
import { one, parse, type Layer, type Page, type SupernoteFile } from './format.ts'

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

function picture(file: SupernoteFile, page: Page): Gray {
  const sideways = ['1090', '1270'].includes(one(page.params.ORIENTATION) ?? '1000')
  const [width, height] = sideways ? [file.height, file.width] : [file.width, file.height]
  const style = one(page.params.PAGESTYLE)
  const layerNames = names(page)
  const drawn: Record<string, Gray> = {}
  page.layers.forEach((layer: Layer, i) => {
    const name = layerNames[i]
    if (!layer.content || name === undefined) return
    if (name === 'BGLAYER' && style?.startsWith('user_')) {
      drawn[name] = background(layer.content, file.width, file.height)
      return
    }
    const protocol = one(layer.params.LAYERPROTOCOL) ?? 'RATTA_RLE' // the only one devices have written since 2020
    if (protocol !== 'RATTA_RLE') throw new Error(`a Supernote page stored in a way this can't read (${protocol})`)
    const whiteStyle = name === 'BGLAYER' && style === 'style_white' && layer.content.length === WHITE_STYLE_BLOCK
    drawn[name] = decodeRle(layer.content, width, height, file.version >= X2_FROM, whiteStyle)
  })

  const out = gray(width, height)
  const showing = visible(page, layerNames)
  const order = one(page.params.LAYERSEQ)?.split(',') ?? []
  for (const name of order.reverse()) { // the order lists the top layer first
    const layer = drawn[name]
    if (!showing[name] || !layer) continue
    if (layer.data.length !== out.data.length) throw new Error('a Supernote page whose layers are different sizes')
    for (let i = 0; i < out.data.length; i++) if (layer.data[i] !== TRANSPARENT) out.data[i] = layer.data[i]
  }
  return out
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

function notebook(bytes: Uint8Array): Notebook {
  const file = parse(bytes)
  const pages = file.pages.map((page, i): NotebookPage => {
    const id = one(page.params.PAGEID) || undefined
    const day = /^P(\d{4})(\d{2})(\d{2})/.exec(id ?? '') // a page id starts with P and when it was made
    return {
      id,
      created: day ? `${day[1]}-${day[2]}-${day[3]}` : undefined,
      keywords: file.keywords.filter((k) => k.page === i).map((k) => strip(k.text)),
      titles: file.titles.filter((t) => t.page === i).map((t) => strip(t.content ? loose.decode(t.content) : '')),
      fingerprint: () => fingerprint(page),
      picture: () => picture(file, page),
      recognition: () => recognition(file, page),
    }
  })
  return { pages }
}

function marks(bytes: Uint8Array): MarkedPage[] {
  const file = parse(bytes)
  // The footer has one PAGE<n> key for each PDF page with marks, n being the PDF's page number.
  const numbers = Object.keys(file.footer).map((k) => /^PAGE(\d+)$/.exec(k)?.[1]).filter((n) => n !== undefined).map(Number)
  if (numbers.length !== file.pages.length) throw new Error("can't tell which PDF page each marked page belongs to")
  return file.pages.map((page, i): MarkedPage => ({
    page: numbers[i],
    picture: () => picture(file, page),
    recognition: () => recognition(file, page),
  }))
}

export const supernote: Reader = { notebook, marks }
