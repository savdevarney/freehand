/**
 * Reads the marks made on a PDF: each marked page put back together (the PDF's own page, fitted
 * to the screen as the device showed it, with the pen in red and the highlighter as a yellow
 * tint), and the words that were underlined or highlighted.
 *
 * Nothing here knows a device: a Reader (src/devices/) gives each marked page's ink as a picture.
 */
import type { MarkedPage } from '../devices/device.ts'
import type { PdfPage, Word } from './pdf.ts'
import { grow, inkMask, shrink, without, type Gray, type Rgb } from './raster.ts'

const INK = [214, 0, 0] // the pen, drawn over the page
const HIGHLIGHT = [255, 214, 64] // the highlighter: a tint, so the words stay readable
const HYPHENS = ['-', '‐', '‑', '­'] // how a word is broken at the end of a line

export interface Strokes { pen: Gray; highlighter: Gray }
/** How the page's points became screen pixels: pixel = point * scale + (left, top). */
export interface Fit { scale: number; left: number; top: number; width: number; height: number }
export interface Marked { kind: 'underline' | 'highlight'; text: string }

/** At least 3, and odd, so a square of this size has a middle. */
function odd(n: number): number {
  const whole = Math.max(3, Math.trunc(n))
  return whole % 2 ? whole : whole + 1
}

/** Rounds a half to the even number, as the first reader did, so boxes land on the same pixels. */
function round(v: number): number {
  const down = Math.floor(v)
  return v - down === 0.5 ? (down % 2 ? down + 1 : down) : Math.round(v)
}

/** The ink split into pen and highlighter. Highlighter strokes are much thicker than pen strokes. */
export function splitInk(ink: Gray): Strokes {
  const everything = inkMask(ink)
  const size = odd(ink.width * 0.0095)
  // Shrinking then growing keeps only what is thicker than a pen; growing a little more covers a
  // stroke's rounded ends, which would otherwise leave slivers of "pen".
  const highlighter = grow(grow(shrink(everything, size), size), 5)
  return { pen: without(everything, highlighter), highlighter }
}

/** How a page of this size in points is fitted to a screen of this size in pixels: as large as fits, in the middle. */
export function fit(page: { width: number; height: number }, screen: { width: number; height: number }): Fit {
  const scale = Math.min(screen.width / page.width, screen.height / page.height)
  const width = Math.ceil(page.width * scale - 0.001), height = Math.ceil(page.height * scale - 0.001)
  return { scale, width, height, left: Math.floor((screen.width - width) / 2), top: Math.floor((screen.height - height) / 2) }
}

/** The picture of a marked page: the PDF's page with the highlighter as a tint and the pen on top. */
export function compose(page: Gray, at: Fit, strokes: Strokes): Rgb {
  const { width, height } = strokes.pen
  const data = new Uint8Array(width * height * 3).fill(255)
  for (let y = 0; y < page.height; y++) {
    for (let x = 0; x < page.width; x++) {
      const to = ((y + at.top) * width + x + at.left) * 3
      if (y + at.top < 0 || y + at.top >= height || x + at.left < 0 || x + at.left >= width) continue
      data[to] = data[to + 1] = data[to + 2] = page.data[y * page.width + x]
    }
  }
  for (let i = 0; i < width * height; i++) {
    if (strokes.pen.data[i]) data.set(INK, i * 3)
    else if (strokes.highlighter.data[i]) {
      for (let c = 0; c < 3; c++) {
        const t = data[i * 3 + c] * HIGHLIGHT[c] + 128
        data[i * 3 + c] = ((t >> 8) + t) >> 8
      }
    }
  }
  return { width, height, data }
}

type Box = [number, number, number, number]

function clip(mask: Gray, box: Box): Box {
  return [Math.max(round(box[0]), 0), Math.max(round(box[1]), 0), Math.min(round(box[2]), mask.width), Math.min(round(box[3]), mask.height)]
}

/** Share of the box's columns that have any ink in them. */
function coverage(mask: Gray, box: Box): number {
  const [x0, y0, x1, y1] = clip(mask, box)
  if (x1 - x0 < 2 || y1 - y0 < 1) return 0
  let columns = 0
  for (let x = x0; x < x1; x++) {
    for (let y = y0; y < y1; y++) if (mask.data[y * mask.width + x]) { columns++; break }
  }
  return columns / (x1 - x0)
}

/** Share of the box's area that is ink. */
function density(mask: Gray, box: Box): number {
  const [x0, y0, x1, y1] = clip(mask, box)
  if (x1 - x0 < 2 || y1 - y0 < 1) return 0
  let inked = 0
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (mask.data[y * mask.width + x]) inked++
  return inked / ((x1 - x0) * (y1 - y0))
}

/**
 * The words under underlines and highlights, as phrases in reading order.
 *
 * Thick ink is a highlight; thin ink just under a printed line is an underline.
 */
export function markedText(pageWords: Word[], at: Fit, strokes: Strokes, underline = 0.6, highlight = 0.5): Marked[] {
  const screen = strokes.pen.width
  const tight = [screen * 0.007, screen * 0.012] // where an underline can sit below the line: tight, then loose
  const loose = [screen * 0.009, screen * 0.019]
  const words = pageWords.map((w) => ({
    text: w.text, line: w.line, kind: undefined as Marked['kind'] | undefined, loose: 0,
    box: [w.box[0] * at.scale + at.left, w.box[1] * at.scale + at.top, w.box[2] * at.scale + at.left, w.box[3] * at.scale + at.top] as Box,
  }))
  const bottom = new Map<number, number>() // one bottom per printed line: lines that mix fonts have words with different bottoms
  for (const w of words) bottom.set(w.line, Math.max(bottom.get(w.line) ?? 0, w.box[3]))

  for (const w of words) {
    const [x0, y0, x1, y1] = w.box
    const low = bottom.get(w.line) as number, height = y1 - y0
    w.loose = coverage(strokes.pen, [x0, low - loose[0], x1, low + loose[1]])
    // by area: the edge of a slanting stroke can brush the next line without covering its words
    if (density(strokes.highlighter, [x0, y0 + 0.2 * height, x1, y1 - 0.2 * height]) >= highlight) w.kind = 'highlight'
    else if (coverage(strokes.pen, [x0, low - tight[0], x1, low + tight[1]]) >= underline) w.kind = 'underline'
  }

  // a pen drifts at the ends of a long underline: extend it to neighbours on the line with some ink under them
  for (let changed = true; changed;) {
    changed = false
    words.forEach((w, i) => {
      if (w.kind || w.loose < 0.2) return
      for (const j of [i - 1, i + 1]) {
        if (words[j]?.kind === 'underline' && words[j].line === w.line) {
          w.kind = 'underline'
          changed = true
          break
        }
      }
    })
  }

  const phrases: Marked[] = []
  let current: Marked | undefined
  words.forEach((w, i) => {
    if (!w.kind) { current = undefined; return }
    if (!current || current.kind !== w.kind) phrases.push(current = { kind: w.kind, text: w.text })
    else if (HYPHENS.some((h) => (current as Marked).text.endsWith(h)) && i > 0 && words[i - 1].line !== w.line) current.text = current.text.slice(0, -1) + w.text // a word broken across lines
    else current.text += ' ' + w.text
  })
  return phrases
}

export interface MarkedPagePicture { page: number; picture: Rgb; page_text: string; marked: Marked[]; handwriting: string }

/** One marked page, read: its picture, the page's own text, what was underlined or highlighted, and the device's recognition. */
export async function readMarkedPage(marks: MarkedPage, ink: Gray, page: PdfPage, trim: (text: string) => string): Promise<MarkedPagePicture> {
  const strokes = splitInk(ink)
  const at = fit(page, ink)
  return {
    page: marks.page,
    picture: compose(await page.render(at.scale, at.width, at.height), at, strokes),
    page_text: trim(page.text),
    marked: markedText(page.words, at, strokes),
    handwriting: marks.recognition(),
  }
}
