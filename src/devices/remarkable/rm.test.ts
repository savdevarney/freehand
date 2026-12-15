import { test } from 'node:test'
import assert from 'node:assert/strict'
import { order, parseRm, rmVersion } from './rm.ts'
import { emptyPage, sample } from './fixtures/make.ts'

const quiet = (): string[] => []

test('a Paper Pro page: its paper grid, its pens, its colours and its highlighted text', () => {
  const told = quiet()
  const scene = parseRm(sample('Color_and_tool_v3.14.4.rm'), (m) => told.push(m))
  assert.equal(scene.version, 6)
  assert.deepEqual(scene.paper, { width: 1620, height: 2160 })
  assert.equal(scene.layers.length, 1)
  assert.equal(scene.layers[0].name, 'Layer 1')
  assert.equal(scene.layers[0].lines.length, 25)
  assert.equal(scene.layers[0].lines.reduce((n, l) => n + l.points.length, 0), 1370)
  assert.deepEqual([...new Set(scene.layers[0].lines.map((l) => l.tool))].sort(), [15, 23], 'ballpoint and shader')
  assert.deepEqual(scene.layers[0].lines[0].rgba, [33, 30, 28, 64], 'the shader gives its colour itself')
  assert.equal(scene.layers[0].highlights.length, 6)
  assert.equal(scene.layers[0].highlights[0].rectangles[0].width.toFixed(1), '367.3')
  assert.deepEqual(told, [])
})

test('layers come bottom first, with their names, and the page keeps its typed text', () => {
  const scene = parseRm(sample('Normal_A_stroke_2_layers_v3.2.2.rm'), () => {})
  assert.deepEqual(scene.layers.map((l) => [l.name, l.visible, l.lines.length]), [['Layer 1', true, 2], ['Layer 2', true, 1]])
  assert.equal(scene.text, 'A\nv3.2.2')
  assert.equal(scene.paper, undefined, 'older pages do not say their paper')
})

test('typed text is put in order by its ids, not by where it is in the file', () => {
  const scene = parseRm(sample('test-crdt-ordering.rm'))
  assert.equal(scene.text, 'A12_Z')
  assert.deepEqual(scene.paper, { width: 1404, height: 1872 })
})

test('text highlighted on a PDF keeps its words and rectangles', () => {
  const scene = parseRm(sample('Wikipedia_highlighted_p1.rm'))
  assert.equal(scene.layers[0].highlights.length, 4)
  assert.ok(scene.layers[0].highlights[0].text.startsWith('The reMarkable uses'))
  assert.ok(scene.layers[0].highlights.every((h) => h.rectangles.length > 0))
})

test('a CRDT sequence is ordered by left and right, and a later author goes first at the same place', () => {
  const item = (id: string, left: string, right: string) => ({ id, left, right, deleted: 0, value: id })
  assert.deepEqual(order([item('1:3', '1:2', '0:0'), item('1:1', '0:0', '1:2'), item('1:2', '1:1', '1:3')]).map((i) => i.id), ['1:1', '1:2', '1:3'])
  assert.deepEqual(order([item('1:5', '0:0', '0:0'), item('2:5', '0:0', '0:0')]).map((i) => i.id), ['2:5', '1:5'])
  assert.deepEqual(order([]).map((i) => i.id), [])
})

test('something that is not a reMarkable page, and a page in the older format, are refused in so many words', () => {
  assert.throws(() => parseRm(new TextEncoder().encode('hello there')), /not a reMarkable page/)
  assert.throws(() => parseRm(emptyPage(5)), /older format, version 5.*version 6/)
  assert.equal(rmVersion(emptyPage(5)), 5)
  assert.equal(rmVersion(new TextEncoder().encode('hello')), undefined)
})

test('a page from a newer format is read the same way, and says so', () => {
  const bytes = Uint8Array.from(sample('Normal_A_stroke_2_layers_v3.2.2.rm'))
  bytes[32] = '7'.charCodeAt(0)
  const told = quiet()
  const scene = parseRm(bytes, (m) => told.push(m))
  assert.equal(scene.version, 7)
  assert.equal(scene.layers[0].lines.length, 2)
  assert.match(told[0], /version 7, newer than this Freehand knows \(6\)/)
})

test('a block type nobody knows is skipped by its length, and named', () => {
  const base = sample('Normal_A_stroke_2_layers_v3.2.2.rm')
  const block = Uint8Array.of(3, 0, 0, 0, 0, 1, 1, 0x7f, 9, 9, 9) // length 3, then its header, type 127, then 3 bytes
  const bytes = new Uint8Array(base.length + block.length)
  bytes.set(base)
  bytes.set(block, base.length)
  const told = quiet()
  const scene = parseRm(bytes, (m) => told.push(m))
  assert.equal(scene.layers[0].lines.length, 2)
  assert.deepEqual(scene.skipped, [127])
  assert.match(told[0], /block types this doesn't know \(127\)/)
})

test('a file cut off inside a block is read up to there', () => {
  const base = sample('Color_and_tool_v3.14.4.rm')
  const told = quiet()
  const scene = parseRm(base.subarray(0, base.length - 100), (m) => told.push(m))
  assert.ok(scene.layers[0].lines.length > 0)
  assert.match(told.join(' '), /ends inside a block/)
})
