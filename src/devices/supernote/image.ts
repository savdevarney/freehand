/**
 * Puts an image on a page the size of a device's screen, ready for write.ts: scaled to fit, on
 * white, as greys. For a picture element (element.ts) it also gives where the image is and the
 * image itself, as greys. The image can be anything the canvas library opens (PNG, JPEG, WebP, GIF, SVG).
 */
import { createCanvas, loadImage } from '@napi-rs/canvas'
import type { Gray } from '../../ink/raster.ts'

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

/** The image file as a page: drawn where `placing` says, see-through parts as paper, colours as their brightness. */
export async function imagePage(file: Uint8Array, page: { width: number; height: number }, placing: Placing = 'top'): Promise<Gray> {
  return (await imagePicture(file, page, placing)).page
}

/** An image as a page and as a picture element wants it: where it is, and itself as greys. */
export interface Picture {
  /** The whole page, with the image drawn on it. */
  page: Gray
  /** Where the image shows on the page, in pixels: left, top, width, height. Only the part on the page. */
  rect: [number, number, number, number]
  /** The image at its own size (made smaller when it is larger than the page), on white. */
  original: Gray
  /** What shows in `rect`: the image at the size it is drawn. */
  fitted: Gray
}

/** The image file as a page, and as the pictures a picture element keeps of it. */
export async function imagePicture(file: Uint8Array, page: { width: number; height: number }, placing: Placing = 'top'): Promise<Picture> {
  const image = await loadImage(Buffer.from(file))
  if (!image.width || !image.height) throw new Error('an image with no size')
  const draw = (width: number, height: number, [x, y, w, h]: [number, number, number, number]): Gray => {
    const canvas = createCanvas(width, height)
    const context = canvas.getContext('2d')
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, width, height)
    context.imageSmoothingEnabled = true
    context.imageSmoothingQuality = 'high'
    context.drawImage(image, x, y, w, h)
    const { data } = context.getImageData(0, 0, width, height)
    const out = new Uint8Array(width * height)
    for (let i = 0; i < out.length; i++) out[i] = (data[i * 4] * 19595 + data[i * 4 + 1] * 38470 + data[i * 4 + 2] * 7471 + 0x8000) >> 16
    return { width, height, data: out }
  }
  const placed = place(image, page, placing)
  const drawn = draw(page.width, page.height, placed)
  const [x0, y0] = [Math.max(0, placed[0]), Math.max(0, placed[1])]
  const [x1, y1] = [Math.min(page.width, placed[0] + placed[2]), Math.min(page.height, placed[1] + placed[3])]
  const rect: [number, number, number, number] = [x0, y0, x1 - x0, y1 - y0]
  const fitted: Gray = { width: rect[2], height: rect[3], data: new Uint8Array(rect[2] * rect[3]) }
  for (let y = 0; y < rect[3]; y++) fitted.data.set(drawn.data.subarray((y0 + y) * page.width + x0, (y0 + y) * page.width + x1), y * rect[2])
  const shrink = Math.min(1, page.width / image.width, page.height / image.height)
  const [w, h] = [Math.max(1, Math.round(image.width * shrink)), Math.max(1, Math.round(image.height * shrink))]
  return { page: drawn, rect, original: draw(w, h, [0, 0, w, h]), fitted }
}
