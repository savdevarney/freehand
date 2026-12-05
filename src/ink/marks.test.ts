import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Word } from './pdf.ts'
import { compose, fit, markedText, splitInk, type Strokes } from './marks.ts'
import { gray, type Gray } from './raster.ts'

/** Fills a rectangle of a picture or a mask. */
function fill(picture: Gray, [x0, y0, x1, y1]: number[], value: number): Gray {
  for (let y = y0; y < y1; y++) picture.data.fill(value, y * picture.width + x0, y * picture.width + x1)
  return picture
}
const at = (picture: Gray, x: number, y: number): number => picture.data[y * picture.width + x]

test('thin strokes are pen and thick ones are highlighter, by the width of the screen', () => {
  const ink = gray(1404, 400)
  fill(ink, [100, 50, 600, 53], 0) // a pen line, 3 pixels thick
  fill(ink, [100, 200, 600, 240], 120) // a highlighter band, 40 thick and grey
  fill(ink, [700, 100, 712, 112], 0) // a blob just under the size that counts as thick (13 on this screen)
  const { pen, highlighter } = splitInk(ink)
  assert.deepEqual([at(pen, 300, 51), at(highlighter, 300, 51)], [255, 0])
  assert.deepEqual([at(pen, 300, 220), at(highlighter, 300, 220)], [0, 255])
  assert.deepEqual([at(pen, 706, 106), at(highlighter, 706, 106)], [255, 0])
  assert.equal(at(highlighter, 98, 220), 255, 'the highlighter is grown a little, to cover a stroke\'s rounded ends')
  assert.equal(at(highlighter, 300, 100), 0)
})

test('a page is fitted to the screen as large as it goes, in the middle', () => {
  assert.deepEqual(fit({ width: 612, height: 792 }, { width: 1404, height: 1872 }), { scale: 1404 / 612, width: 1404, height: 1817, left: 0, top: 27 })
  assert.deepEqual(fit({ width: 351, height: 468 }, { width: 1404, height: 1872 }), { scale: 4, width: 1404, height: 1872, left: 0, top: 0 })
  assert.deepEqual(fit({ width: 800, height: 400 }, { width: 1404, height: 1872 }), { scale: 1.755, width: 1404, height: 702, left: 0, top: 585 })
})

test('the picture of a marked page: the page in the middle, the highlighter as a tint, the pen on top in red', () => {
  const blank = (): Gray => gray(20, 30, 0)
  const strokes: Strokes = { pen: fill(blank(), [2, 12, 6, 14], 255), highlighter: fill(blank(), [2, 12, 18, 20], 255) }
  const page = fill(gray(20, 10), [0, 5, 20, 10], 100) // white above, grey below
  const picture = compose(page, { scale: 1, left: 0, top: 10, width: 20, height: 10 }, strokes)
  const colour = (x: number, y: number): number[] => [...picture.data.subarray((y * 20 + x) * 3, (y * 20 + x) * 3 + 3)]
  assert.deepEqual([picture.width, picture.height], [20, 30])
  assert.deepEqual(colour(10, 2), [255, 255, 255], 'outside the page is white')
  assert.deepEqual(colour(19, 17), [100, 100, 100], 'the page itself')
  assert.deepEqual(colour(3, 13), [214, 0, 0], 'pen, even where the highlighter is too')
  assert.deepEqual(colour(10, 13), [255, 214, 64], 'highlighter over white')
  assert.deepEqual(colour(10, 16), [100, 84, 25], 'highlighter over grey: the page shows through')
  assert.deepEqual(colour(10, 25), [255, 255, 255])
})

/** A screen 1000 wide, where a point is a pixel, and two printed lines of words. */
function scene(): { words: Word[]; strokes: Strokes; here: { scale: number; left: number; top: number; width: number; height: number } } {
  const words: Word[] = [
    { text: 'alpha', line: 0, box: [100, 100, 200, 120] }, { text: 'beta', line: 0, box: [210, 100, 300, 120] }, { text: 'gam-', line: 0, box: [310, 100, 400, 120] },
    { text: 'ma', line: 1, box: [100, 140, 160, 160] }, { text: 'delta', line: 1, box: [170, 140, 260, 160] }, { text: 'end', line: 1, box: [270, 140, 330, 160] },
  ]
  return { words, strokes: { pen: gray(1000, 300, 0), highlighter: gray(1000, 300, 0) }, here: { scale: 1, left: 0, top: 0, width: 1000, height: 300 } }
}

test('ink just under a printed line is an underline, and thick ink over words is a highlight', () => {
  const s = scene()
  fill(s.strokes.pen, [100, 122, 300, 124], 255) // under alpha and beta
  fill(s.strokes.highlighter, [170, 140, 260, 160], 255) // over delta
  assert.deepEqual(markedText(s.words, s.here, s.strokes), [{ kind: 'underline', text: 'alpha beta' }, { kind: 'highlight', text: 'delta' }])
})

test('an underline that trails off still takes the word it trails under, and a word broken across lines is joined', () => {
  const s = scene()
  fill(s.strokes.pen, [100, 122, 340, 124], 255) // all of alpha and beta, a third of gam-
  fill(s.strokes.pen, [100, 162, 160, 164], 255) // ma, on the next line
  assert.deepEqual(markedText(s.words, s.here, s.strokes), [{ kind: 'underline', text: 'alpha beta gamma' }])
  const short = scene()
  fill(short.strokes.pen, [100, 122, 320, 124], 255) // only a ninth of gam-: not enough
  assert.deepEqual(markedText(short.words, short.here, short.strokes), [{ kind: 'underline', text: 'alpha beta' }])
})

test('ink that only brushes a word is not a mark: a short tick, a stroke through the words, a thin edge of highlighter', () => {
  const s = scene()
  fill(s.strokes.pen, [100, 122, 140, 124], 255) // under less than half of alpha
  fill(s.strokes.pen, [210, 109, 300, 111], 255) // through beta, not under it
  fill(s.strokes.highlighter, [170, 140, 260, 146], 255) // the top edge of delta only
  assert.deepEqual(markedText(s.words, s.here, s.strokes), [])
})

test('words on a line that mixes fonts share the line\'s bottom, and the page\'s place on the screen is taken into account', () => {
  const words: Word[] = [{ text: 'small', line: 0, box: [50, 54, 100, 60] }, { text: 'BIG', line: 0, box: [105, 50, 150, 62] }]
  const strokes: Strokes = { pen: gray(1000, 400, 0), highlighter: gray(1000, 400, 0) }
  // twice the size, moved 10 right and 100 down: the line's bottom is at 62 * 2 + 100 = 224
  fill(strokes.pen, [110, 226, 310, 228], 255)
  assert.deepEqual(markedText(words, { scale: 2, left: 10, top: 100, width: 800, height: 200 }, strokes), [{ kind: 'underline', text: 'small BIG' }])
})
