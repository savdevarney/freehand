import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isBlank, inkMask } from '../../ink/raster.ts'
import { splitInk } from '../../ink/marks.ts'
import { drawScene, drawStrokes } from './draw.ts'
import { parseRm, type Layer, type Line, type Scene } from './rm.ts'
import { sample } from './fixtures/make.ts'

const line = (tool: number, from: [number, number], to: [number, number], width = 8, color = 0): Line => ({
  tool, color, rgba: undefined, thickness: 1,
  points: [from, to].map(([x, y]) => ({ x, y, speed: 0, direction: 0, width, pressure: 0 })),
})
const scene = (...layers: Partial<Layer>[]): Scene => ({
  version: 6, paper: undefined, text: '', skipped: [],
  layers: layers.map((l, i) => ({ id: `0:${i}`, name: `Layer ${i + 1}`, visible: true, lines: [], highlights: [], ...l })),
})
const at = (g: { width: number; data: Uint8Array }, x: number, y: number): number => g.data[y * g.width + x]

test('a page is drawn at its paper size, with x measured from the middle', () => {
  const g = drawScene(scene({ lines: [line(15, [-100, 50], [100, 50])] }))
  assert.deepEqual([g.width, g.height], [1404, 1872])
  assert.ok(at(g, 702, 50) < 40, 'the middle of the line is on the middle of the page')
  assert.ok(at(g, 602 + 5, 50) < 40 && at(g, 802 - 5, 50) < 40, 'its ends are 100 either side')
  assert.equal(at(g, 100, 50), 255)
  assert.equal(at(g, 702, 200), 255)
  const big = drawScene(scene({ lines: [line(15, [0, 10], [10, 10])] }), { size: { width: 1620, height: 2160 } })
  assert.deepEqual([big.width, big.height], [1620, 2160])
  assert.ok(at(big, 815, 10) < 40)
})

test('a page that says its paper size is drawn on it, and ink below the paper can make the page taller', () => {
  const s = parseRm(sample('Color_and_tool_v3.14.4.rm'))
  assert.deepEqual([drawScene(s).width, drawScene(s).height], [1620, 2160])
  const low = scene({ lines: [line(15, [0, 100], [0, 2500])] })
  assert.equal(drawScene(low).height, 1872)
  assert.ok(drawScene(low, { extend: true }).height >= 2500)
})

test('the samples draw something, and the layers can be drawn apart', () => {
  for (const name of ['Color_and_tool_v3.14.4.rm', 'Normal_A_stroke_2_layers_v3.2.2.rm', 'Wikipedia_highlighted_p1.rm']) {
    assert.ok(!isBlank(drawScene(parseRm(sample(name)))), name)
  }
  const two = parseRm(sample('Normal_A_stroke_2_layers_v3.2.2.rm'))
  const all = drawScene(two), first = drawScene(two, { layer: (_, i) => i === 0 }), second = drawScene(two, { layer: (_, i) => i === 1 })
  const count = (g: typeof all): number => inkMask(g).data.filter(Boolean).length
  assert.ok(count(first) > 0 && count(second) > 0)
  assert.ok(count(all) >= Math.max(count(first), count(second)))
  assert.ok(count(drawScene(scene({ visible: false, lines: [line(15, [0, 5], [50, 5])] }))) === 0, 'a layer the writer hid is not drawn')
})

test('the pen and the highlighter are drawn apart, and the marks reader can tell them apart too', () => {
  const s = scene({ lines: [line(15, [-300, 100], [-100, 100]), line(5, [100, 300], [400, 300])] })
  const { pen, highlighter } = drawStrokes(s)
  assert.ok(at(pen, 502, 100) < 40 && at(highlighter, 502, 100) === 255)
  assert.ok(at(highlighter, 1002, 300) < 200 && at(pen, 1002, 300) === 255)
  const split = splitInk(drawScene(s))
  assert.ok(split.pen.data[100 * 1404 + 502] === 255 && split.highlighter.data[100 * 1404 + 502] === 0, 'thin ink is pen')
  assert.ok(split.highlighter.data[300 * 1404 + 1002] === 255 && split.pen.data[300 * 1404 + 1002] === 0, 'broad ink is highlighter')
})

test('text highlighted on a PDF is drawn as a highlighter, and an eraser leaves no ink', () => {
  const { pen, highlighter } = drawStrokes(parseRm(sample('Wikipedia_highlighted_p1.rm')))
  assert.ok(isBlank(pen))
  assert.ok(!isBlank(highlighter))
  assert.ok(isBlank(drawScene(scene({ lines: [line(6, [0, 10], [200, 10], 30)] }))))
})

test('a white pen lightens what is under it', () => {
  const g = drawScene(scene({ lines: [line(15, [-100, 50], [100, 50], 8, 0), line(15, [-100, 50], [100, 50], 16, 2)] }))
  assert.equal(at(g, 702, 50), 255)
})
