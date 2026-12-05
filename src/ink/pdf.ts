/**
 * A PDF page as Freehand needs it to read marks: a grey picture of the page at any size, and its
 * words with where each one sits, so ink can be matched to the words under it.
 *
 * pdf.js (Mozilla's, Apache-2.0) parses the PDF and draws it. Where each letter sits comes from
 * walking the page's drawing commands; grouping the letters into words and lines is Freehand's own.
 */
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createCanvas } from '@napi-rs/canvas'
import { AnnotationMode, OPS, getDocument, type PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { Gray } from './raster.ts'

/** A word on the page. The box is in points from the page's top left, as the page is shown. */
export interface Word { text: string; line: number; box: [x0: number, y0: number, x1: number, y1: number] }

export interface PdfPage {
  /** The page's size in points, as shown (after any rotation). */
  width: number
  height: number
  /** The words in the order the PDF draws them. `line` is the same for words on one line. */
  words: Word[]
  /** The page's text, one printed line per line. */
  text: string
  /** A grey picture of the page, `scale` pixels to a point, exactly this many pixels. */
  render(scale: number, width: number, height: number): Promise<Gray>
}

export interface Pdf { pages: number; page(number: number): Promise<PdfPage>; close(): Promise<void> }

/** a, b, c, d, e, f: x' = ax + cy + e, y' = bx + dy + f. */
type Matrix = [number, number, number, number, number, number]
const mul = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
]

/** One letter: where it starts and ends along its line, its box, and how tall its font is. */
interface Letter { text: string; start: [number, number]; end: [number, number]; along: [number, number]; size: number; box: [number, number, number, number] }

interface Glyph { unicode: string; width: number; isSpace: boolean }
interface Font { fontMatrix?: number[]; ascent?: number; descent?: number; bbox?: number[]; vertical?: boolean }

interface TextState {
  ctm: Matrix; text: Matrix; x: number; y: number; lineX: number; lineY: number
  font: Font | undefined; size: number; flip: number; charSpacing: number; wordSpacing: number; stretch: number; leading: number; rise: number
}

/**
 * Every letter on the page, in drawing order, placed the way pdf.js places it when it draws:
 * the text matrix, then the offset along the line, then the font size.
 */
async function letters(page: PDFPageProxy, base: Matrix): Promise<Letter[]> {
  const list = await page.getOperatorList({ annotationMode: AnnotationMode.DISABLE })
  const found: Letter[] = []
  const stack: TextState[] = []
  let s: TextState = {
    ctm: base, text: [1, 0, 0, 1, 0, 0], x: 0, y: 0, lineX: 0, lineY: 0,
    font: undefined, size: 0, flip: 1, charSpacing: 0, wordSpacing: 0, stretch: 1, leading: 0, rise: 0,
  }
  const move = (x: number, y: number): void => { s.x = s.lineX += x; s.y = s.lineY += y }
  const setFont = (name: string, size: number): void => {
    s.font = page.commonObjs.has(name) ? page.commonObjs.get(name) as Font : page.objs.has(name) ? page.objs.get(name) as Font : undefined
    s.size = Math.abs(size)
    s.flip = size < 0 ? -1 : 1
  }
  const show = (glyphs: (Glyph | number | null)[]): void => {
    const font = s.font
    if (!font || !s.size || font.vertical) return
    const unit = s.size * (font.fontMatrix?.[0] ?? 0.001)
    const stretch = s.stretch * s.flip
    // A font's own rise and fall above and below the line; without them, a usual font's.
    let rise = font.ascent, fall = font.descent
    if (!rise && !fall) [rise, fall] = font.bbox && font.bbox[3] > font.bbox[1] ? [font.bbox[3] * (font.fontMatrix?.[3] ?? 0.001), font.bbox[1] * (font.fontMatrix?.[3] ?? 0.001)] : [0.9, -0.1]
    rise = rise ?? 0.8; fall = fall ?? -0.2
    if (rise - fall < 1) [rise, fall] = [rise / (rise - fall), fall / (rise - fall)] // a letter's box is at least as tall as the font size
    const m = mul(s.ctm, s.text)
    const at = (x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
    const up = s.size * s.flip
    let x = 0
    for (const glyph of glyphs) {
      if (glyph === null) continue
      if (typeof glyph === 'number') { x -= glyph * s.size / 1000; continue }
      const width = glyph.width * unit
      const y = s.y + s.rise
      const start = at(s.x + x * stretch, y), end = at(s.x + (x + width) * stretch, y)
      const corners = [at(s.x + x * stretch, y + rise * up), at(s.x + (x + width) * stretch, y + rise * up), at(s.x + x * stretch, y + fall * up), at(s.x + (x + width) * stretch, y + fall * up)]
      const along: [number, number] = [m[0] * stretch, m[1] * stretch]
      const length = Math.hypot(along[0], along[1]) || 1
      found.push({
        text: glyph.unicode, start, end, along: [along[0] / length, along[1] / length],
        size: Math.sqrt(Math.abs((m[0] * m[3] - m[1] * m[2]) * stretch)) * s.size,
        box: [Math.min(...corners.map((c) => c[0])), Math.min(...corners.map((c) => c[1])), Math.max(...corners.map((c) => c[0])), Math.max(...corners.map((c) => c[1]))],
      })
      x += width + ((glyph.isSpace ? s.wordSpacing : 0) + s.charSpacing) * s.flip
    }
    s.x += x * stretch
  }

  for (let i = 0; i < list.fnArray.length; i++) {
    const a = list.argsArray[i] as never[]
    switch (list.fnArray[i]) {
      case OPS.save: case OPS.beginGroup: stack.push({ ...s }); break
      case OPS.restore: case OPS.endGroup: case OPS.paintFormXObjectEnd: s = stack.pop() ?? s; break
      case OPS.transform: s.ctm = mul(s.ctm, a as unknown as Matrix); break
      case OPS.paintFormXObjectBegin: stack.push({ ...s }); if (a[0]) s.ctm = mul(s.ctm, a[0] as unknown as Matrix); break
      case OPS.beginText: s.text = [1, 0, 0, 1, 0, 0]; s.x = s.y = s.lineX = s.lineY = 0; break
      case OPS.setCharSpacing: s.charSpacing = a[0]; break
      case OPS.setWordSpacing: s.wordSpacing = a[0]; break
      case OPS.setHScale: s.stretch = (a[0] as number) / 100; break
      case OPS.setLeading: s.leading = -a[0]; break
      case OPS.setTextRise: s.rise = a[0]; break
      case OPS.setFont: setFont(a[0], a[1]); break
      case OPS.setGState: for (const [key, value] of a[0] as [string, never][]) if (key === 'Font') setFont(value[0], value[1]); break
      case OPS.setTextMatrix: s.text = Array.from(a[0] as number[]) as Matrix; s.x = s.y = s.lineX = s.lineY = 0; break
      case OPS.moveText: move(a[0], a[1]); break
      case OPS.setLeadingMoveText: s.leading = a[1]; move(a[0], a[1]); break
      case OPS.nextLine: move(0, s.leading); break
      case OPS.showText: case OPS.showSpacedText: show(a[0]); break
      case OPS.nextLineShowText: move(0, s.leading); show(a[0]); break
      case OPS.nextLineSetSpacingShowText: s.wordSpacing = a[0]; s.charSpacing = a[1]; move(0, s.leading); show(a[2]); break
    }
  }
  return found
}

/** A gap wider than this share of the font size is a space between words. */
const SPACE = 0.15
/** A jump along the line, or off it, of more than this share of the font size starts a new line. */
const BREAK = 0.8
/** The same letter drawn again within this share of the font size is bold made by printing twice. */
const TWICE = 0.1

/**
 * Groups letters into lines and words by where the pen moves between them: on the same line while
 * each letter starts about where the last one ended, a space where there is a gap, and a new line
 * for a jump. Returns the words, and the text line by line.
 */
function read(all: Letter[]): { words: Word[]; text: string } {
  const lines: Letter[][] = []
  let last: Letter | undefined
  let lastText = ''
  for (const letter of all) {
    let fresh = true
    if (last && letter.along[0] * last.along[0] + letter.along[1] * last.along[1] >= 0.999) {
      const size = letter.size || 1
      if (letter.text === lastText && Math.hypot(letter.end[0] - last.end[0], letter.end[1] - last.end[1]) / size < TWICE) continue
      const dx = letter.start[0] - last.end[0], dy = letter.start[1] - last.end[1]
      const gap = (letter.along[0] * dx + letter.along[1] * dy) / size
      const off = (-letter.along[1] * dx + letter.along[0] * dy) / size
      if (Math.abs(off) < BREAK && Math.abs(gap) < BREAK) { // a letter tucked back under the last one ("F.") is still on the line
        fresh = false
        if (gap >= SPACE && lastText !== ' ') lines.at(-1)?.push({ ...letter, text: ' ', start: last.end, end: letter.start, box: [letter.start[0], letter.start[1], letter.start[0], letter.start[1]] })
      }
    }
    if (fresh) lines.push([])
    lines.at(-1)?.push(letter)
    last = letter
    lastText = letter.text
  }

  const words: Word[] = []
  lines.forEach((line, n) => {
    let word: Word | undefined
    for (const letter of line) {
      if (letter.text === ' ') { word = undefined; continue }
      if (!word) words.push(word = { text: '', line: n, box: [...letter.box] })
      word.text += letter.text
      word.box = [Math.min(word.box[0], letter.box[0]), Math.min(word.box[1], letter.box[1]), Math.max(word.box[2], letter.box[2]), Math.max(word.box[3], letter.box[3])]
    }
  })
  return { words, text: lines.map((line) => line.map((l) => l.text).join('')).join('\n') }
}

/** An sRGB value as light, 0 to 1. */
const LIGHT = Float64Array.from({ length: 256 }, (_, v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))

/**
 * How bright a colour looks, as a grey: the light it gives off, weighted by how the eye sees red,
 * green and blue. E-ink shows a colour as about this grey, and it is the grey the first reader drew.
 */
function brightness(r: number, g: number, b: number): number {
  if (r === g && g === b) return r
  const light = 0.2225 * LIGHT[r] + 0.7169 * LIGHT[g] + 0.0606 * LIGHT[b]
  return Math.round(255 * (light <= 0.0031308 ? 12.92 * light : 1.055 * light ** (1 / 2.4) - 0.055))
}

const require = createRequire(import.meta.url)
/** pdf.js's own data files: the fonts every PDF may use without carrying them, character maps, and decoders. */
const data = (folder: string): string => pathToFileURL(join(dirname(require.resolve('pdfjs-dist/package.json')), folder)).href + '/'

export async function openPdf(bytes: Uint8Array): Promise<Pdf> {
  const task = getDocument({
    data: new Uint8Array(bytes), // pdf.js takes the buffer for itself
    verbosity: 0,
    fontExtraProperties: true, // each font's rise and fall, for the letters' boxes
    standardFontDataUrl: data('standard_fonts'), cMapUrl: data('cmaps'), wasmUrl: data('wasm'), iccUrl: data('iccs'),
  })
  const doc = await task.promise
  return {
    pages: doc.numPages,
    close: () => task.destroy(),
    async page(number) {
      const page = await doc.getPage(number)
      const view = page.getViewport({ scale: 1 })
      const { words, text } = read(await letters(page, view.transform as Matrix))
      return {
        width: view.width, height: view.height, words, text,
        async render(scale, width, height) {
          const canvas = createCanvas(width, height)
          const context = canvas.getContext('2d')
          await page.render({ canvas: canvas as never, canvasContext: context as never, viewport: page.getViewport({ scale }) }).promise
          const rgba = context.getImageData(0, 0, width, height).data
          const out = new Uint8Array(width * height)
          for (let i = 0; i < out.length; i++) out[i] = brightness(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2])
          return { width, height, data: out }
        },
      }
    },
  }
}
