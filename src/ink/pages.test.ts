import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Reader } from '../devices/device.ts'
import { Problem, Store, scan, setStatus, slugify, stateJson, status, type NotebookState } from './pages.ts'
import { decodePng, gray } from './raster.ts'

interface FakePage { id?: string; created?: string; ink: string; keywords?: string[]; titles?: string[]; says?: string }

/** A reader for a made-up device: a notebook file is a JSON list of pages, and a page with no ink is blank. */
const reader: Reader = {
  notebook: (file) => ({
    pages: (JSON.parse(Buffer.from(file).toString('utf8')) as FakePage[]).map((p) => ({
      id: p.id, created: p.created, keywords: p.keywords ?? [], titles: p.titles ?? [],
      fingerprint: () => p.ink, picture: () => gray(4, 3, p.ink ? 0 : 255), recognition: () => p.says ?? '',
    })),
  }),
  marks: () => [],
}

function setup(): { root: string; store: Store; out: string; write: (name: string, pages: FakePage[]) => string; read: (slug: string) => NotebookState; lines: string[] } {
  const root = mkdtempSync(join(tmpdir(), 'freehand-pages-test-'))
  const store = new Store(join(root, 'state'))
  const write = (name: string, pages: FakePage[]): string => {
    const path = join(root, name)
    writeFileSync(path, JSON.stringify(pages))
    return path
  }
  return { root, store, out: join(root, 'out'), write, read: (slug) => JSON.parse(readFileSync(join(root, 'state', `${slug}.json`), 'utf8')) as NotebookState, lines: [] }
}

test('a first scan records every page, draws the ones with ink, and leaves out what was written before --since', () => {
  const t = setup()
  const path = t.write('My Notes.note', [
    { id: 'A', created: '2026-05-01', ink: 'aaaa', says: 'hello', keywords: ['todo'] },
    { id: 'B', created: '2026-05-02', ink: '' },
    { id: 'C', created: '2020-01-01', ink: 'cccc' },
  ])
  const [scanned] = scan(t.store, reader, [path], t.out, '2026-01-01', (l) => t.lines.push(l))
  assert.deepEqual([scanned.notebook, scanned.file, scanned.pages], ['my-notes', 'My Notes.note', 3])
  assert.deepEqual(scanned.counts, { new: 2, changed: 0, unchanged: 0, blank: 1, skipped: 1 })
  assert.deepEqual(t.lines, ['my-notes: 3 pages | new 2 | changed 0 | unchanged 0 | blank 1 | skipped 1'])

  const picture = join(t.out, 'my-notes', 'p0001.png')
  assert.deepEqual(scanned.waiting, [{ notebook: 'my-notes', page: 1, page_id: 'A', created: '2026-05-01', status: 'unparsed', keywords: ['todo'], titles: [], handwriting: 'hello', picture }])
  assert.deepEqual([decodePng(readFileSync(picture)).width, decodePng(readFileSync(picture)).height], [4, 3])
  assert.deepEqual(JSON.parse(readFileSync(join(t.out, 'my-notes', 'p0001.json'), 'utf8')), { notebook: 'my-notes', page: 1, page_id: 'A', created: '2026-05-01', status: 'unparsed', keywords: ['todo'], titles: [], handwriting: 'hello' })
  assert.ok(!existsSync(join(t.out, 'my-notes', 'p0002.png')), 'a blank page is not drawn')

  const state = t.read('my-notes')
  assert.deepEqual([state.freehand, state.slug, state.source], [1, 'my-notes', 'My Notes.note'])
  assert.deepEqual(Object.keys(state.pages.A), ['page', 'hash', 'created', 'status', 'seen_at'], 'the keys in the order they have always been written')
  assert.deepEqual([state.pages.B.status, state.pages.C.status, state.pages.C.hash], ['blank', 'skipped', 'cccc'])
  assert.match(state.pages.A.seen_at as string, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+00:00$/)
  assert.ok(!readFileSync(join(t.root, 'state', 'my-notes.json'), 'utf8').includes('hello'), 'the state holds nothing a page says')
})

test('a page with keywords or titles has them in its fingerprint, the way the state files always had', () => {
  const t = setup()
  scan(t.store, reader, [t.write('k.note', [{ id: 'A', ink: 'aaaa', keywords: ['todo', 'café'] }, { id: 'B', ink: 'aaaa' }])], t.out, undefined, () => {})
  // sha256('aaaa' + '["todo", "café"]'), the list written as Python's json.dumps(..., ensure_ascii=False) writes it
  assert.deepEqual([t.read('k').pages.A.hash, t.read('k').pages.B.hash], ['c2eff028be17b2c7', 'aaaa'])
})

test('a second scan: unchanged pages are left alone, but a page still waiting is drawn again', () => {
  const t = setup()
  const pages = [{ id: 'A', ink: 'aaaa' }, { id: 'B', ink: 'bbbb' }]
  const path = t.write('n.note', pages)
  scan(t.store, reader, [path], t.out, undefined, () => {})
  setStatus(t.store, 'n', ['2'], 'parsed')
  const [again] = scan(t.store, reader, [path], join(t.root, 'out2'), undefined, () => {})
  assert.deepEqual(again.counts, { new: 0, changed: 0, unchanged: 2, blank: 0, skipped: 0 })
  assert.deepEqual(again.waiting.map((w) => [w.page, w.status]), [[1, 'unparsed']])
})

test('ink that differs on a page that was read is a change; a page that is gone is removed; pages keep their id when they move', () => {
  const t = setup()
  const path = t.write('n.note', [{ id: 'A', ink: 'a1' }, { id: 'B', ink: 'b1' }, { id: 'C', ink: 'c1' }])
  scan(t.store, reader, [path], t.out, undefined, () => {})
  setStatus(t.store, 'n', ['A', 'C'], 'processed')
  t.write('n.note', [{ id: 'C', ink: 'c1' }, { id: 'A', ink: 'a2' }, { id: 'D', ink: 'd1' }])
  const [scanned] = scan(t.store, reader, [path], t.out, undefined, () => {})
  assert.deepEqual(scanned.counts, { new: 1, changed: 1, unchanged: 1, blank: 0, skipped: 0 })
  const state = t.read('n')
  assert.deepEqual(Object.fromEntries(Object.entries(state.pages).map(([id, e]) => [id, [e.page, e.status]])), { A: [2, 'changed'], B: [2, 'removed'], C: [1, 'processed'], D: [3, 'unparsed'] })
  assert.deepEqual(scanned.waiting.map((w) => [w.page_id, w.status]), [['A', 'changed'], ['D', 'unparsed']])
  // page 2 is now both A and the removed B: a number means the page still there
  assert.deepEqual(setStatus(t.store, 'n', ['2'], 'parsed'), ['n: parsed 1, processed 1, removed 1, unparsed 1 | next: [3]'])
  assert.equal(t.read('n').pages.B.status, 'removed')
})

test('pages a device gives no id are told apart by where they are', () => {
  const t = setup()
  scan(t.store, reader, [t.write('old.note', [{ ink: 'x' }, { ink: 'y' }])], t.out, undefined, () => {})
  assert.deepEqual(Object.keys(t.read('old').pages), ['index-0', 'index-1'])
  assert.equal(t.read('old').pages['index-0'].created, undefined)
})

test('the status line counts pages by status and names the next ten to read', () => {
  const t = setup()
  scan(t.store, reader, [t.write('a.note', Array.from({ length: 12 }, (_, i) => ({ id: `P${i}`, ink: `i${i}` }))), t.write('b.note', [{ id: 'X', ink: '' }])], t.out, undefined, () => {})
  assert.deepEqual(status(t.store), ['a: unparsed 12 | next: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]', 'b: blank 1'])
  assert.deepEqual(status(t.store, 'b'), ['b: blank 1'])
  const lines = setStatus(t.store, 'a', ['1', 'P1'], 'parsed')
  assert.deepEqual(lines, ['a: parsed 2, unparsed 10 | next: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12]'])
  assert.match(t.read('a').pages.P0.read_at as string, /\+00:00$/)
  setStatus(t.store, 'a', ['3'], 'archived')
  assert.equal(t.read('a').pages.P2.read_at, undefined, 'only reading a page records when it was read')
})

test('a mistake in what was asked is a Problem that says what', () => {
  const t = setup()
  scan(t.store, reader, [t.write('a.note', [{ id: 'A', ink: 'a' }])], t.out, undefined, () => {})
  assert.throws(() => setStatus(t.store, 'a', ['1'], 'done'), (e: Error) => e instanceof Problem && e.message === 'status must be one of archived, blank, changed, parsed, processed, removed, skipped, unparsed')
  assert.throws(() => setStatus(t.store, 'a', ['9'], 'parsed'), /no page 9 in a/)
  assert.throws(() => setStatus(t.store, 'nope', ['1'], 'parsed'), /no state for nope/)
  assert.throws(() => status(t.store, 'nope'), Problem)
})

test('marks on a PDF are not a notebook: the file is skipped with a line saying what reads it', () => {
  const t = setup()
  assert.deepEqual(scan(t.store, reader, [join(t.root, 'Proof.pdf.mark')], t.out, undefined, (l) => t.lines.push(l)), [])
  assert.deepEqual(t.lines, ['skip Proof.pdf.mark: marks on a PDF are read with freehand marks'])
})

test('a notebook\'s name becomes a short file name, and two that shorten the same each keep their own state', () => {
  assert.equal(slugify('My Notes (2026).note'), 'my-notes-2026')
  assert.equal(slugify('Ünïcode — ok.note'), 'n-code-ok')
  assert.equal(slugify('x'.repeat(80) + '.note').length, 60)
  const t = setup()
  scan(t.store, reader, [t.write('Plan A.note', [{ id: 'A', ink: 'a' }]), t.write('plan-a.note', [{ id: 'B', ink: 'b' }])], t.out, undefined, () => {})
  assert.deepEqual([t.read('plan-a').source, t.read('plan-a-2').source], ['Plan A.note', 'plan-a.note'])
  assert.equal(t.store.slugFor('plan-a.note'), 'plan-a-2')
  assert.deepEqual(t.store.all().map((s) => s.slug), ['plan-a-2', 'plan-a'])
})

test('state is written with every character outside ASCII escaped, and files that start with _ are not notebooks', () => {
  assert.equal(stateJson({ source: 'Café ✦.note' }), '{\n  "source": "Caf\\u00e9 \\u2726.note"\n}\n')
  const t = setup()
  scan(t.store, reader, [t.write('a.note', [{ id: 'A', ink: 'a' }])], t.out, undefined, () => {})
  writeFileSync(join(t.root, 'state', '_drive.json'), '{}')
  assert.deepEqual(t.store.all().map((s) => s.slug), ['a'])
  assert.deepEqual(new Store(join(t.root, 'missing')).all(), [])
})
