/**
 * Puts an image on a page the size of a device's screen, ready for write.ts: scaled to fit, on
 * white, as greys. The image can be anything the canvas library opens (PNG, JPEG, WebP, GIF, SVG).
 */
import { createCanvas, loadImage } from '@napi-rs/canvas'
import type { Gray } from '../../ink/raster.ts'
import type { Rect } from './format.ts'

/** Where on the page the image sits: at the top with room to write under it, in the middle, or over the whole page. */
export type Placing = 'top' | 'middle' | 'fill'
export const PLACINGS: readonly Placing[] = ['top', 'middle', 'fill']

/** The white kept around an image, as a share of the page's width. */
const MARGIN = 0.05
/** A small image is made larger to be seen, but not past this: it would only blur. */
const LARGEST = 3

/** The rectangle an image is drawn in: left, top, width, height, in the page's pixels. */
export function place(image: { width: number; height: number }, page: { width: number; height: number }, placing: Placing): [number, number, number, number] {
  if (placing === 'fill') { // cover the page, cut evenly where the shapes differ
    const scale = Math.max(page.width / image.width, page.height / image.height)
    const [w, h] = [Math.round(image.width * scale), Math.round(image.height * scale)]
    return [Math.round((page.width - w) / 2), Math.round((page.height - h) / 2), w, h]
  }
  const margin = Math.round(page.width * MARGIN)
  const scale = Math.min((page.width - 2 * margin) / image.width, (page.height - 2 * margin) / image.height, LARGEST)
  const [w, h] = [Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale))]
  return [Math.round((page.width - w) / 2), placing === 'top' ? margin : Math.round((page.height - h) / 2), w, h]
}

/**
 * The image file as a page: drawn where `placing` says, see-through parts as paper, colours as
 * their brightness. `box` is the rectangle the image was drawn in, the part of it on the page.
 */
export async function imagePage(file: Uint8Array, page: { width: number; height: number }, placing: Placing = 'top'): Promise<{ picture: Gray; box: Rect }> {
  const image = await loadImage(Buffer.from(file))
  if (!image.width || !image.height) throw new Error('an image with no size')
  const canvas = createCanvas(page.width, page.height)
  const context = canvas.getContext('2d')
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, page.width, page.height)
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'
  const [x, y, w, h] = place(image, page, placing)
  context.drawImage(image, x, y, w, h)
  const { data } = context.getImageData(0, 0, page.width, page.height)
  const out = new Uint8Array(page.width * page.height)
  for (let i = 0; i < out.length; i++) out[i] = (data[i * 4] * 19595 + data[i * 4 + 1] * 38470 + data[i * 4 + 2] * 7471 + 0x8000) >> 16
  const [left, top] = [Math.max(0, x), Math.max(0, y)]
  const box: Rect = [left, top, Math.min(page.width, x + w) - left, Math.min(page.height, y + h) - top]
  return { picture: { width: page.width, height: page.height, data: out }, box }
}
