/**
 * A PDF page as Freehand needs it to read marks: a grey picture of the page at any size, and its
 * words with where each one sits, so ink can be matched to the words under it.
 *
 * pdf.js (Mozilla's, Apache-2.0) parses the PDF and draws it. Where each letter sits comes from
 * walking the page's drawing commands; grouping the letters into words and lines is Freehand's own.
 * pdf-lib reads the one thing pdf.js leaves out: the text a PDF says a drawn shape stands for.
 */
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createCanvas } from '@napi-rs/canvas'
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFString, decodePDFRawStream } from 'pdf-lib'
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
 *
 * `spans` has one entry for each marked stretch of the page's own drawing commands, in order (the
 * BDC operators): the letters drawn inside it when it is a Span, the kind that can carry the text
 * its letters stand for, and none otherwise.
 */
async function letters(page: PDFPageProxy, base: Matrix): Promise<{ found: Letter[]; spans: Letter[][] }> {
  const list = await page.getOperatorList({ annotationMode: AnnotationMode.DISABLE })
  const found: Letter[] = []
  const spans: Letter[][] = []
  const open: (Letter[] | undefined)[] = [] // the marked stretches a letter is inside, innermost last
  let forms = 0 // how deep in drawings the page borrows: their commands are not the page's own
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
      const letter: Letter = {
        text: glyph.unicode, start, end, along: [along[0] / length, along[1] / length],
        size: Math.sqrt(Math.abs((m[0] * m[3] - m[1] * m[2]) * stretch)) * s.size,
        box: [Math.min(...corners.map((c) => c[0])), Math.min(...corners.map((c) => c[1])), Math.max(...corners.map((c) => c[0])), Math.max(...corners.map((c) => c[1]))],
      }
      found.push(letter)
      for (const span of open) span?.push(letter)
      x += width + ((glyph.isSpace ? s.wordSpacing : 0) + s.charSpacing) * s.flip
    }
    s.x += x * stretch
  }

  for (let i = 0; i < list.fnArray.length; i++) {
    const a = list.argsArray[i] as never[]
    switch (list.fnArray[i]) {
      case OPS.save: case OPS.beginGroup: stack.push({ ...s }); break
      case OPS.restore: case OPS.endGroup: s = stack.pop() ?? s; break
      case OPS.paintFormXObjectEnd: forms--; s = stack.pop() ?? s; break
      case OPS.transform: s.ctm = mul(s.ctm, a as unknown as Matrix); break
      case OPS.paintFormXObjectBegin: forms++; stack.push({ ...s }); if (a[0]) s.ctm = mul(s.ctm, a[0] as unknown as Matrix); break
      case OPS.beginMarkedContentProps: {
        const inside: Letter[] | undefined = !forms && a[0] === 'Span' ? [] : undefined
        if (!forms) spans.push(inside ?? [])
        open.push(inside)
        break
      }
      case OPS.beginMarkedContent: open.push(undefined); break
      case OPS.endMarkedContent: open.pop(); break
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
  return { found, spans }
}

const WHITE = '\0\t\n\f\r '
const DELIMITERS = '()<>[]{}/%'

/** A PDF string's bytes as text: UTF-16 or UTF-8 when it says so, and otherwise one character a byte. */
function decodeText(bytes: string): string {
  if (bytes.startsWith('\xfe\xff')) return new TextDecoder('utf-16be').decode(Buffer.from(bytes.slice(2), 'latin1'))
  if (bytes.startsWith('\xef\xbb\xbf')) return Buffer.from(bytes.slice(3), 'latin1').toString('utf8')
  return bytes
}

/** The bytes of a string written in brackets, with its escapes undone. */
function literal(raw: string): string {
  return raw.slice(1, -1).replace(/\\([0-7]{1,3}|\r\n|[\s\S])/g, (_, e: string) =>
    /^[0-7]/.test(e) ? String.fromCharCode(parseInt(e, 8) & 255) : ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '\n': '', '\r': '', '\r\n': '' } as Record<string, string>)[e] ?? e)
}

/** The text a marked stretch says it stands for, from the properties written beside it. */
function actualIn(properties: string): string | undefined {
  const at = /\/ActualText\s*(?=[(<])/.exec(properties)
  if (!at) return undefined
  const value = properties.slice(at.index + at[0].length)
  if (value[0] === '<') {
    const hex = value.slice(1, value.indexOf('>')).replace(/\s/g, '')
    return decodeText(Buffer.from(hex.length % 2 ? hex + '0' : hex, 'hex').toString('latin1'))
  }
  return decodeText(literal(value.slice(0, endOfString(value, 0))))
}

/** Where the bracketed string that starts at `from` ends: brackets inside it pair up, and an escaped one doesn't count. */
function endOfString(content: string, from: number): number {
  let depth = 0
  for (let i = from; i < content.length; i++) {
    if (content[i] === '\\') i++
    else if (content[i] === '(') depth++
    else if (content[i] === ')' && !--depth) return i + 1
  }
  return content.length
}

/**
 * For each marked stretch in a page's drawing commands, in order, the text it says its letters
 * stand for, if it says. A PDF writer uses this where a drawn shape is not the character meant:
 * the hyphen a font swaps in between digits, a ligature, a hyphen added at the end of a line.
 * `named` looks up properties the commands refer to by name.
 */
export function spanTexts(content: string, named: (name: string) => string | undefined): (string | undefined)[] {
  const out: (string | undefined)[] = []
  let before = '' // the last thing written before an operator: for BDC, its properties
  for (let i = 0; i < content.length;) {
    const c = content[i]
    if (WHITE.includes(c) || c === '[' || c === ']' || c === '{' || c === '}') { i++; continue }
    if (c === '%') { while (i < content.length && content[i] !== '\n' && content[i] !== '\r') i++; continue }
    let end: number
    if (c === '(') end = endOfString(content, i)
    else if (c === '<' && content[i + 1] === '<') {
      let depth = 0
      for (end = i; end < content.length; end++) {
        if (content[end] === '(') end = endOfString(content, end) - 1
        else if (content.startsWith('<<', end)) { depth++; end++ }
        else if (content[end] === '<') end = content.indexOf('>', end) < 0 ? content.length : content.indexOf('>', end)
        else if (content.startsWith('>>', end)) { end++; if (!--depth) { end++; break } }
      }
    } else if (c === '<' || c === '>' || c === ')') end = c === '<' ? content.indexOf('>', i) + 1 || content.length : i + 1
    else {
      end = i + 1
      while (end < content.length && !WHITE.includes(content[end]) && !DELIMITERS.includes(content[end])) end++
      const word = content.slice(i, end)
      if (c !== '/' && !/^[+-]?[\d.]+$/.test(word)) { // an operator
        if (word === 'BDC') out.push(before.startsWith('<<') ? actualIn(before) : before.startsWith('/') ? named(before.slice(1)) : undefined)
        // a picture written in with the commands: its bytes could hold anything, so skip to its end
        if (word === 'ID') end = (/[\s]EI(?=[\s]|$)/.exec(content.slice(end))?.index ?? content.length) + end + 3
      }
    }
    before = content.slice(i, end)
    i = end
  }
  return out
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
      if (!letter.text && !word) continue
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
  // The PDF read a second time, only for a page that marks letters as standing for other text.
  let second: Promise<PDFDocument | undefined> | undefined
  const actualTexts = async (number: number): Promise<(string | undefined)[] | undefined> => {
    second ??= PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false }).catch(() => undefined)
    try {
      const node = (await second)?.getPage(number - 1).node
      if (!node) return undefined
      const contents = node.Contents()
      const streams = contents instanceof PDFArray ? contents.asArray().map((ref) => node.context.lookup(ref)) : [contents]
      const commands = streams.map((stream) => (stream instanceof PDFRawStream ? Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1') : '')).join('\n')
      const properties = node.Resources()?.lookupMaybe(PDFName.of('Properties'), PDFDict)
      return spanTexts(commands, (name) => properties?.lookupMaybe(PDFName.of(name), PDFDict)?.lookupMaybe(PDFName.of('ActualText'), PDFString, PDFHexString)?.decodeText())
    } catch {
      return undefined // a PDF this can't take apart keeps the characters its fonts give
    }
  }
  return {
    pages: doc.numPages,
    close: () => task.destroy(),
    async page(number) {
      const page = await doc.getPage(number)
      const view = page.getViewport({ scale: 1 })
      const { found, spans } = await letters(page, view.transform as Matrix)
      if (spans.some((inside) => inside.length)) {
        const actual = await actualTexts(number)
        // only when both readings found the same marked stretches, so each text goes to its own letters
        if (actual?.length === spans.length) {
          spans.forEach((inside, i) => {
            const stands = actual[i]
            if (stands !== undefined) inside.forEach((letter, j) => { letter.text = j ? '' : stands })
          })
        }
      }
      const { words, text } = read(found)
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

/**
 * The size of each page of a PDF in points, as it is shown (its crop box, turned if the page is
 * rotated), from the first page. Reads the page tree only, so it is quick: no text, no drawing.
 */
export async function pdfPageSizes(bytes: Uint8Array): Promise<{ width: number; height: number }[]> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false })
  return doc.getPages().map((page) => {
    const { width, height } = page.getCropBox()
    const turned = Math.abs(page.getRotation().angle) % 180 === 90
    return turned ? { width: height, height: width } : { width, height }
  })
}
