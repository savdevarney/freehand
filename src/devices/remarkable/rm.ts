/**
 * Reads a reMarkable page's ink: the `.rm` file, format version 6 (software 3.0 and newer).
 *
 * A file is a header, then blocks, each a length, a type and its content. Content is made of
 * tagged values (an index and a kind, then the value) and sub-blocks (a tag, a length, and the
 * values inside). A page is a tree of groups (the layers) holding lines, highlighted text and
 * a block of typed text; every list in it is a CRDT sequence, whose items say which item they
 * come after and before, and are put in order here.
 *
 * Written from the open readers' code and their sample files, not from a reMarkable: see
 * README.md. A block type this doesn't know is skipped by its length; a file newer than version
 * 6 is read the same way, and says so.
 */
import type { Warn } from '../device.ts'

/** The paper grid when a page doesn't say: a reMarkable 2's. */
export const DEFAULT_PAPER = { width: 1404, height: 1872 }

/** One sampled point of a stroke: where, and how the pen was moving and pressed. */
export interface Point { x: number; y: number; speed: number; direction: number; width: number; pressure: number }

/** A stroke. `tool` and `color` are the device's own numbers (see `TOOLS` and `COLOURS` in draw.ts). */
export interface Line {
  tool: number
  color: number
  /** Red, green, blue and alpha, when the page gives the colour itself (the highlighter's, the Paper Pro's). */
  rgba: [number, number, number, number] | undefined
  thickness: number
  points: Point[]
}

/** Text highlighted on a PDF or an ebook: the words, and the rectangles they sit in. */
export interface Highlight {
  text: string
  color: number
  rgba: [number, number, number, number] | undefined
  rectangles: { x: number; y: number; width: number; height: number }[]
}

/** A writing layer. */
export interface Layer {
  id: string
  /** What the writer called it, or '' when the page doesn't say. */
  name: string
  visible: boolean
  lines: Line[]
  highlights: Highlight[]
}

export interface Scene {
  /** The file's format version (6 for what this reads in full). */
  version: number
  /** The page's paper grid, when it says: a reMarkable 2's is 1404 x 1872. */
  paper: { width: number; height: number } | undefined
  /** The layers, bottom first, the order they are drawn in. */
  layers: Layer[]
  /** The text typed on the page, if any, as plain text. */
  text: string
  /** Block types this didn't know and skipped, by number. */
  skipped: number[]
}

const HEADER = /^reMarkable \.lines file, version=(\d+)/
const HEADER_LENGTH = 43

/** The newest version this was written against. */
const KNOWN = 6

class Unreadable extends Error {}

/** A CRDT id: who (one byte) and when (a counter), as the key it is looked up by. */
type Id = string
const ROOT: Id = '0:1'
const END: Id = '0:0'

interface Item<T> { id: Id; left: Id; right: Id; deleted: number; value: T | undefined }

/** Reads the values inside one block, within the bytes it holds. */
class Block {
  pos: number
  readonly end: number
  readonly view: DataView
  readonly bytes: Uint8Array
  /** The block's own version, which changes how a line is stored. */
  readonly version: number

  constructor(bytes: Uint8Array, start: number, end: number, version: number) {
    this.bytes = bytes
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    this.pos = start
    this.end = end
    this.version = version
  }

  private need(n: number): void {
    if (this.pos + n > this.end) throw new Unreadable('a block that ends too soon')
  }
  remaining(): number { return this.end - this.pos }
  u8(): number { this.need(1); return this.bytes[this.pos++] }
  u16(): number { this.need(2); const v = this.view.getUint16(this.pos, true); this.pos += 2; return v }
  u32(): number { this.need(4); const v = this.view.getUint32(this.pos, true); this.pos += 4; return v }
  f32(): number { this.need(4); const v = this.view.getFloat32(this.pos, true); this.pos += 4; return v }
  f64(): number { this.need(8); const v = this.view.getFloat64(this.pos, true); this.pos += 8; return v }
  varuint(): number {
    let result = 0, scale = 1
    for (;;) {
      const byte = this.u8()
      result += (byte & 0x7f) * scale
      scale *= 128
      if (!(byte & 0x80)) return result
      if (scale > 2 ** 56) throw new Unreadable('a number too long')
    }
  }
  /** An id as stored inside a value: one byte, then a counter. */
  rawId(): Id { const who = this.u8(); return `${who}:${this.varuint()}` }

  /** The index and kind of the tag next, without moving. */
  peek(): [index: number, kind: number] | undefined {
    const at = this.pos
    try {
      const tag = this.varuint()
      return [Math.floor(tag / 16), tag % 16]
    } catch { return undefined } finally { this.pos = at }
  }
  has(index: number, kind: number): boolean {
    if (this.remaining() <= 0) return false
    const tag = this.peek()
    return tag !== undefined && tag[0] === index && tag[1] === kind
  }
  private tag(index: number, kind: number): void {
    const tag = this.peek()
    if (!tag || tag[0] !== index || tag[1] !== kind) throw new Unreadable(`expected value ${index} of kind ${kind}`)
    this.varuint()
  }

  id(index: number): Id { this.tag(index, 0xf); return this.rawId() }
  bool(index: number): boolean { this.tag(index, 0x1); return this.u8() !== 0 }
  byte(index: number): number { this.tag(index, 0x1); return this.u8() }
  int(index: number): number { this.tag(index, 0x4); return this.u32() }
  float(index: number): number { this.tag(index, 0x4); return this.f32() }
  double(index: number): number { this.tag(index, 0x8); return this.f64() }
  intIf(index: number): number | undefined { return this.has(index, 0x4) ? this.int(index) : undefined }

  /** Reads a sub-block: what `read` takes from it, and then on to its end, whatever is left unread. */
  sub<T>(index: number, read: (inside: Block, length: number) => T): T {
    this.tag(index, 0xc)
    const length = this.u32()
    this.need(length)
    const start = this.pos
    const result = read(this, length)
    if (this.pos > start + length) throw new Unreadable('a value longer than it said')
    this.pos = start + length
    return result
  }

  /** A string: its length, whether it is ASCII, and its bytes, which are UTF-8. */
  string(index: number): string {
    return this.sub(index, (b) => {
      const length = b.varuint()
      b.u8()
      b.need(length)
      const text = new TextDecoder().decode(b.bytes.subarray(b.pos, b.pos + length))
      b.pos += length
      return text
    })
  }

  /** A value with the time it was set: the time is dropped. */
  lww<T>(index: number, read: (b: Block) => T): T {
    return this.sub(index, (b) => { b.id(1); return read(b) })
  }
}

/** Reads a colour that is stored as one number, blue lowest, alpha highest. */
function colour(packed: number): [number, number, number, number] {
  return [(packed >>> 16) & 0xff, (packed >>> 8) & 0xff, packed & 0xff, (packed >>> 24) & 0xff]
}

function point(b: Block, version: number): Point {
  const x = b.f32(), y = b.f32()
  if (version === 1) { // floats, as the first versions stored them: put in the scale the later ones use
    const speed = b.f32() * 4, direction = (255 * b.f32()) / (Math.PI * 2), width = Math.round(b.f32() * 4), pressure = b.f32() * 255
    return { x, y, speed, direction, width, pressure }
  }
  const speed = b.u16(), width = b.u16(), direction = b.u8(), pressure = b.u8()
  return { x, y, speed, direction, width, pressure }
}

/** A sequence item's place in its list, then its value if it has one. */
function item<T>(b: Block, itemType: number, value: (inside: Block) => T): { parent: Id; item: Item<T> } {
  const parent = b.id(1), id = b.id(2), left = b.id(3), right = b.id(4), deleted = b.int(5)
  let result: T | undefined
  if (b.has(6, 0xc)) {
    result = b.sub(6, (inside) => {
      const type = inside.u8()
      if (type !== itemType) throw new Unreadable(`an item of kind ${type}, not ${itemType}`)
      return value(inside)
    })
  }
  return { parent, item: { id, left, right, deleted, value: result } }
}

/** Puts a CRDT sequence in order: each item after the one on its left and before the one on its right. */
export function order<T>(items: Item<T>[]): Item<T>[] {
  const byId = new Map(items.map((i) => [i.id, i]))
  const START = 'start', STOP = 'end'
  const inDegree = new Map<string, number>(), after = new Map<string, string[]>()
  const nodes = new Set<string>([START, STOP])
  const edge = (from: string, to: string): void => {
    nodes.add(from); nodes.add(to)
    inDegree.set(to, (inDegree.get(to) ?? 0) + 1)
    after.set(from, [...(after.get(from) ?? []), to])
  }
  for (const it of items) {
    const left = it.left === END || !byId.has(it.left) ? START : it.left
    const right = it.right === END || !byId.has(it.right) ? STOP : it.right
    nodes.add(it.id)
    edge(left, it.id)
    edge(it.id, right)
  }
  // Items added at the same place: the later author goes first, then the earlier counter.
  const key = (node: string): [number, number, number] => {
    if (node === START) return [0, 0, 0]
    if (node === STOP) return [2, 0, 0]
    const [who, when] = node.split(':').map(Number)
    return [1, -who, when]
  }
  const before = (a: string, b: string): boolean => {
    const x = key(a), y = key(b)
    return x[0] !== y[0] ? x[0] < y[0] : x[1] !== y[1] ? x[1] < y[1] : x[2] < y[2]
  }
  const ready: string[] = [...nodes].filter((n) => !inDegree.get(n))
  const out: Item<T>[] = []
  const done = new Set<string>()
  while (ready.length) {
    let best = 0
    for (let i = 1; i < ready.length; i++) if (before(ready[i], ready[best])) best = i
    const [node] = ready.splice(best, 1)
    done.add(node)
    const found = byId.get(node)
    if (found) out.push(found)
    if (node === STOP) break
    for (const next of after.get(node) ?? []) {
      const left = (inDegree.get(next) ?? 1) - 1
      inDegree.set(next, left)
      if (left === 0) ready.push(next)
    }
  }
  // A cycle, or what a damaged file leaves behind: what wasn't reached, in the order it was found.
  for (const it of items) if (!done.has(it.id)) out.push(it)
  return out
}

interface Group { id: Id; name: string; visible: boolean; children: Item<Line | Highlight | Id>[] }

/** The format version a `.rm` file says it is, or undefined when it isn't one. */
export function rmVersion(file: Uint8Array): number | undefined {
  const found = HEADER.exec(new TextDecoder('latin1').decode(file.subarray(0, HEADER_LENGTH)))
  return found ? Number(found[1]) : undefined
}

/** The words for a page this can't read, which is a version older than 6. */
export function olderThanKnown(version: number): string {
  return `a reMarkable page in the older format, version ${version}: this reads version 6 (software 3.0 and newer). Open the notebook on the tablet or the desktop app once, and it is updated.`
}

/** Parses a page's ink. Throws when the file isn't a reMarkable `.rm` this can read, and says which kind. */
export function parseRm(file: Uint8Array, warn: Warn = console.error): Scene {
  const head = new TextDecoder('latin1').decode(file.subarray(0, HEADER_LENGTH))
  const found = HEADER.exec(head)
  if (!found) throw new Error("not a reMarkable page (the file doesn't start the way a .rm file does)")
  const version = Number(found[1])
  if (version < KNOWN) throw new Error(olderThanKnown(version))
  if (version > KNOWN) warn(`a reMarkable page in format version ${version}, newer than this Freehand knows (${KNOWN}): read the same way. If a page looks wrong, update Freehand.`)

  const groups = new Map<Id, Group>([[ROOT, { id: ROOT, name: '', visible: true, children: [] }]])
  let paper: Scene['paper']
  let text = ''
  const skipped = new Set<number>()
  let broken = 0

  for (let at = HEADER_LENGTH; at + 8 <= file.length;) {
    const view = new DataView(file.buffer, file.byteOffset, file.byteLength)
    const length = view.getUint32(at, true)
    const [, , current, type] = [file[at + 4], file[at + 5], file[at + 6], file[at + 7]]
    const start = at + 8, end = start + length
    at = end
    if (end > file.length) { warn('a reMarkable page that ends inside a block: read up to there'); break }
    const b = new Block(file, start, end, current)
    try {
      if (type === 0x01) { // a group is made: the tree's own id for it
        const id = b.id(1)
        if (!groups.has(id)) groups.set(id, { id, name: '', visible: true, children: [] })
      } else if (type === 0x02) { // a group's name and whether it shows
        const id = b.id(1)
        const group = groups.get(id) ?? { id, name: '', visible: true, children: [] }
        groups.set(id, group)
        group.name = b.lww(2, (v) => v.string(2))
        group.visible = b.lww(3, (v) => v.bool(2))
      } else if (type === 0x04) { // a group inside a group: which one, and where
        const { parent, item: it } = item(b, 0x02, (v) => v.id(2))
        const holder = groups.get(parent)
        if (holder) holder.children.push(it)
      } else if (type === 0x05) { // a line
        const { parent, item: it } = item(b, 0x03, (v) => lineOf(v))
        groups.get(parent)?.children.push(it)
      } else if (type === 0x03) { // highlighted text
        const { parent, item: it } = item(b, 0x01, (v) => highlightOf(v))
        groups.get(parent)?.children.push(it)
      } else if (type === 0x07) {
        text = rootText(b)
      } else if (type === 0x0d) { // the scene's own facts: the paper grid is the last
        b.lww(1, (v) => v.id(2))
        if (b.remaining() > 0 && b.has(2, 0xc)) b.lww(2, (v) => v.bool(2))
        if (b.remaining() > 0 && b.has(3, 0xc)) b.lww(3, (v) => v.bool(2))
        if (b.remaining() > 0 && b.has(5, 0xc)) {
          paper = b.sub(5, (v) => { const w = v.u32(), h = v.u32(); return { width: w, height: h } })
          if (!(paper.width > 0 && paper.height > 0 && paper.width < 20000 && paper.height < 40000)) paper = undefined
        }
      } else if ([0x00, 0x08, 0x09, 0x0a].includes(type)) {
        // what this doesn't draw: the migration, a deleted item, the authors, the page's counts
      } else {
        skipped.add(type)
      }
    } catch (e) {
      if (!(e instanceof Unreadable) && !(e instanceof RangeError)) throw e
      broken++
    }
  }
  if (skipped.size) warn(`a reMarkable page with block types this doesn't know (${[...skipped].sort((a, b) => a - b).join(', ')}): skipped. If a page looks wrong, update Freehand.`)
  if (broken) warn(`a reMarkable page with ${broken} block${broken === 1 ? '' : 's'} this couldn't read: left out`)

  const layerOf = (g: Group): Layer => {
    const layer: Layer = { id: g.id, name: g.name, visible: g.visible, lines: [], highlights: [] }
    const walk = (group: Group, seen: Set<Id>): void => {
      for (const child of order(group.children)) {
        const value = child.value
        if (value === undefined || child.deleted > 0) continue
        if (typeof value === 'string') {
          const inner = groups.get(value)
          if (inner && !seen.has(value)) walk(inner, new Set([...seen, value]))
        } else if ('points' in value) layer.lines.push(value)
        else layer.highlights.push(value)
      }
    }
    walk(g, new Set([g.id]))
    return layer
  }

  const root = groups.get(ROOT) as Group
  const layers: Layer[] = []
  const loose: Group = { id: ROOT, name: '', visible: true, children: root.children.filter((c) => typeof c.value !== 'string') }
  for (const child of order(root.children)) {
    if (typeof child.value !== 'string' || child.deleted > 0) continue
    const g = groups.get(child.value)
    if (g) layers.push(layerOf(g))
  }
  if (loose.children.length) layers.push(layerOf(loose)) // ink that isn't in a layer, which pages written by the tablet don't have
  return { version, paper, layers, text, skipped: [...skipped] }
}

function lineOf(b: Block): Line {
  const tool = b.int(1), color = b.int(2), thickness = b.double(3)
  b.float(4) // where the stroke starts along its length: only the device's own drawing needs it
  const version = b.version === 1 ? 1 : 2
  const size = version === 1 ? 24 : 14
  const points = b.sub(5, (inside, length) => {
    if (length % size) throw new Unreadable('points of a size this does not know')
    return Array.from({ length: length / size }, () => point(inside, version))
  })
  let rgba: Line['rgba']
  try {
    b.id(6)
    if (b.remaining() >= 3 && b.has(7, 0xf)) b.id(7)
    if (b.has(8, 0x4)) rgba = colour(b.int(8))
  } catch (e) {
    if (!(e instanceof Unreadable)) throw e
  }
  return { tool, color, rgba, thickness, points }
}

function highlightOf(b: Block): Highlight {
  b.intIf(2)
  b.intIf(3)
  const color = b.int(4)
  const text = b.string(5)
  const rectangles = b.sub(6, (inside) => {
    const n = inside.varuint()
    return Array.from({ length: n }, () => ({ x: inside.f64(), y: inside.f64(), width: inside.f64(), height: inside.f64() }))
  })
  const rgba = b.has(10, 0x4) ? colour(b.int(10)) : undefined
  return { text, color, rgba, rectangles }
}

/** The page's typed text, in reading order. Its styles (headings, bullets) aren't read. */
function rootText(b: Block): string {
  b.id(1)
  const items: Item<string>[] = []
  b.sub(2, (all) => {
    all.sub(1, (list) => list.sub(1, (inside) => {
      const count = inside.varuint()
      for (let n = 0; n < count; n++) {
        inside.sub(0, (one) => {
          const id = one.id(2), left = one.id(3), right = one.id(4), deleted = one.int(5)
          let value = ''
          if (one.has(6, 0xc)) {
            value = one.sub(6, (s) => {
              const length = s.varuint()
              s.u8()
              const chars = new TextDecoder().decode(s.bytes.subarray(s.pos, s.pos + length))
              s.pos += length
              // a format code travels on an empty string: nothing to say
              return chars
            })
          }
          items.push({ id, left, right, deleted, value })
        })
      }
    }))
  })
  // each item's first character has its id and the rest follow: one item for every character
  const chars: Item<string>[] = []
  for (const it of items) {
    const [who, when] = it.id.split(':').map(Number)
    const pieces = it.deleted > 0 ? Array.from({ length: it.deleted }, () => '') : [...(it.value ?? '')]
    pieces.forEach((c, i) => {
      chars.push({
        id: `${who}:${when + i}`,
        left: i === 0 ? it.left : `${who}:${when + i - 1}`,
        right: i === pieces.length - 1 ? it.right : `${who}:${when + i + 1}`,
        deleted: it.deleted > 0 ? 1 : 0,
        value: c,
      })
    })
  }
  return order(chars).filter((c) => c.deleted === 0).map((c) => c.value ?? '').join('')
}
