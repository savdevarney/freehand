/**
 * Draws a reMarkable page's ink as a grey picture: dark ink on white, one pixel for each unit of
 * the page's paper grid (1404 x 1872 on a reMarkable 2, 1620 x 2160 on a Paper Pro).
 *
 * Ink's x is measured from the middle of the page, so it is moved right by half the width. A
 * highlighter (and the shader, and text highlighted on a PDF) is drawn broad, in a mid grey, and
 * kept apart from the pen: `drawStrokes` gives both, and `drawScene` the two laid together.
 * The marks reader (src/ink/marks.ts) tells pen from highlighter by thickness, and a stroke here
 * is far broader than any pen's.
 *
 * Colour is drawn as how dark it is: the picture is grey. Widths follow the points' own width,
 * which the open readers (rmc, remarkable-mcp) draw by too, but the pens' textures are not
 * imitated.
 */
import { gray, type Gray } from '../../ink/raster.ts'
import { DEFAULT_PAPER, type Layer, type Line, type Scene } from './rm.ts'

/** What a tool draws as: its kind, and how it looks. Numbers are the device's own tool ids. */
type Kind = 'pen' | 'pencil' | 'highlighter' | 'shader' | 'eraser'
const TOOLS: Record<number, Kind> = {
  0: 'pen', 12: 'pen', // paintbrush
  1: 'pencil', 14: 'pencil', 7: 'pencil', 13: 'pencil', // pencil, mechanical pencil
  2: 'pen', 15: 'pen', // ballpoint
  3: 'pen', 16: 'pen', // marker
  4: 'pen', 17: 'pen', // fineliner
  21: 'pen', // calligraphy
  5: 'highlighter', 18: 'highlighter',
  23: 'shader',
  6: 'eraser', 8: 'eraser', // eraser, erase area
}

/** How dark each of the device's named colours is drawn (0 is black). Light colours are kept dark enough to count as ink. */
const SHADES: Record<number, number> = {
  0: 0, 1: 128, 2: 255, 3: 170, 4: 120, 5: 140, 6: 90, 7: 100, 8: 128, 9: 160, 10: 120, 11: 130, 12: 110, 13: 170,
}

const HIGHLIGHT = 150 // a highlighter, shader or highlighted text: dark enough to be ink, light enough to read through
const HIGHLIGHT_WIDTH = 28 // grid units: broader than any pen
const LEAST = 1.2 // the least a pen's drawn width, in grid units

export interface DrawOptions {
  /** Which layers to draw. Default: the ones the writer has showing. */
  layer?: (layer: Layer, index: number) => boolean
  /** The picture's size in grid units, with x from the middle. Default: the page's own paper. */
  size?: { width: number; height: number }
  /** Make the picture taller when ink goes below the paper, as a page written past the end of the screen does. */
  extend?: boolean
}

export interface Strokes { pen: Gray; highlighter: Gray }

/** The kind of tool a line was drawn with. A tool this doesn't know is drawn as a pen. */
export function kind(line: Line): Kind {
  return TOOLS[line.tool] ?? 'pen'
}

function shade(line: Line): number {
  if (line.rgba) {
    const [r, g, b] = line.rgba
    const light = 0.299 * r + 0.587 * g + 0.114 * b
    return light > 250 ? 255 : Math.min(light, 170)
  }
  return SHADES[line.color] ?? 0
}

/** The page's paper grid. */
export function paperOf(scene: Scene): { width: number; height: number } {
  return scene.paper ?? DEFAULT_PAPER
}

/** The size the picture has: the paper, or taller when asked and ink goes past it. */
function sizeOf(scene: Scene, options: DrawOptions): { width: number; height: number } {
  const base = options.size ?? paperOf(scene)
  if (!options.extend || options.size) return base
  let bottom = base.height
  for (const layer of scene.layers) {
    for (const line of layer.lines) for (const p of line.points) bottom = Math.max(bottom, Math.ceil(p.y + 8))
    for (const h of layer.highlights) for (const r of h.rectangles) bottom = Math.max(bottom, Math.ceil(r.y + r.height))
  }
  return { width: base.width, height: Math.min(bottom, base.height * 8) }
}

/** Darkens the picture under a disc: darker wins, and a white pen lightens instead. */
function stamp(picture: Gray, cx: number, cy: number, radius: number, value: number): void {
  const { width, height, data } = picture
  const x0 = Math.max(0, Math.floor(cx - radius - 1)), x1 = Math.min(width - 1, Math.ceil(cx + radius + 1))
  const y0 = Math.max(0, Math.floor(cy - radius - 1)), y1 = Math.min(height - 1, Math.ceil(cy + radius + 1))
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const cover = Math.min(1, Math.max(0, radius + 0.5 - Math.hypot(x + 0.5 - cx, y + 0.5 - cy)))
      if (cover <= 0) continue
      const at = y * width + x
      const old = data[at]
      data[at] = value >= 255 ? Math.round(old + cover * (255 - old)) : Math.min(old, Math.round(255 - cover * (255 - value)))
    }
  }
}

function stroke(picture: Gray, line: Line, dx: number, value: number, widthOf: (p: Line['points'][number]) => number): void {
  const points = line.points
  if (!points.length) return
  const first = points[0]
  stamp(picture, first.x + dx, first.y, widthOf(first) / 2, value)
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i]
    const wa = widthOf(a) / 2, wb = widthOf(b) / 2
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    const steps = Math.max(1, Math.ceil(length / Math.max(0.5, Math.min(wa, wb) * 0.5)))
    for (let s = 1; s <= steps; s++) {
      const t = s / steps
      stamp(picture, a.x + (b.x - a.x) * t + dx, a.y + (b.y - a.y) * t, wa + (wb - wa) * t, value)
    }
  }
}

function fill(picture: Gray, x: number, y: number, width: number, height: number, value: number): void {
  const x0 = Math.max(0, Math.round(x)), x1 = Math.min(picture.width, Math.round(x + width))
  const y0 = Math.max(0, Math.round(y)), y1 = Math.min(picture.height, Math.round(y + height))
  for (let row = y0; row < y1; row++) {
    for (let col = x0; col < x1; col++) picture.data[row * picture.width + col] = Math.min(picture.data[row * picture.width + col], value)
  }
}

/** The ink of the wanted layers, the pen and the highlighter each on its own white picture. */
export function drawStrokes(scene: Scene, options: DrawOptions = {}): Strokes {
  const { width, height } = sizeOf(scene, options)
  const pen = gray(width, height), highlighter = gray(width, height)
  const dx = width / 2
  const wanted = options.layer ?? ((l: Layer) => l.visible)
  scene.layers.forEach((layer, index) => {
    if (!wanted(layer, index)) return
    for (const h of layer.highlights) for (const r of h.rectangles) fill(highlighter, r.x + dx, r.y, r.width, r.height, HIGHLIGHT)
    for (const line of layer.lines) {
      const what = kind(line)
      if (what === 'eraser') continue // an eraser's strokes record where it went, not ink
      if (what === 'highlighter' || what === 'shader') {
        stroke(highlighter, line, dx, HIGHLIGHT, () => HIGHLIGHT_WIDTH)
        continue
      }
      const factor = what === 'pencil' ? 0.8 : 1
      const value = what === 'pencil' ? Math.max(shade(line), 70) : shade(line)
      stroke(pen, line, dx, value, (p) => Math.max(LEAST, (p.width / 4) * factor))
    }
  })
  return { pen, highlighter }
}

/** The page's ink, pen and highlighter together, on white. */
export function drawScene(scene: Scene, options: DrawOptions = {}): Gray {
  const { pen, highlighter } = drawStrokes(scene, options)
  const out = gray(pen.width, pen.height)
  for (let i = 0; i < out.data.length; i++) out.data[i] = Math.min(pen.data[i], highlighter.data[i])
  return out
}
