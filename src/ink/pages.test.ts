import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Device, Heading, Link, Reader, Tagged } from '../devices/device.ts'
import { supernoteFacts } from '../devices/supernote/files.ts'
import { Problem, Store, scan, setStatus, slugify, stateJson, status, type NotebookState } from './pages.ts'
import { crop, decodePng, gray, type Gray } from './raster.ts'

interface FakePage { id?: string; created?: string; ink: string; keywords?: string[]; titles?: string[]; says?: string; headings?: Heading[]; tagged?: Tagged[]; links?: Link[] }
/** A made-up notebook file: a list of pages, or the pages with the device's id for the notebook and something to warn about. */
type FakeFile = FakePage[] | { id?: string; warn?: string; pages: FakePage[] }

/**
 * A reader for a made-up device: a notebook file is JSON, and a page with no ink is blank. A page
 * is 40 by 30: its template is the top row, and its ink is everything from the third row down.
 */
const reader: Reader = {
  notebook: (document, warn) => {
    const stored = JSON.parse(Buffer.from(document.read(document.files()[0])).toString('utf8')) as FakeFile
    const { id, warn: warning, pages } = Array.isArray(stored) ? { id: undefined, warn: undefined, pages: stored } : stored
    if (warning) warn?.(warning)
    const draw = (p: FakePage, template: boolean): Gray => {
      const picture = gray(40, 30, p.ink ? 0 : 255)
      if (p.ink) picture.data.fill(255, 0, 80)
      if (p.ink && template) picture.data.fill(0, 0, 40)
      return picture
    }
    return {
      id,
      pages: pages.map((p) => ({
        id: p.id, created: p.created, keywords: p.keywords ?? [], titles: p.titles ?? [],
        headings: p.headings ?? [], tagged: p.tagged ?? [], links: p.links ?? [],
        fingerprint: () => p.ink, picture: () => draw(p, true), ink: () => draw(p, false), layers: () => [], recognition: () => p.says ?? '',
      })),
    }
  },
  marks: () => [],
}
const device: Device = { ...supernoteFacts, reader }

function setup(): { root: string; store: Store; out: string; write: (name: string, pages: FakeFile) => string; read: (slug: string) => NotebookState; lines: string[] } {
  const root = mkdtempSync(join(tmpdir(), 'freehand-pages-test-'))
  const store = new Store(join(root, 'state'))
  const write = (name: string, pages: FakeFile): string => {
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
  const [scanned] = scan(t.store, device, [path], t.out, '2026-01-01', (l) => t.lines.push(l))
  assert.deepEqual([scanned.notebook, scanned.file, scanned.pages], ['my-notes', 'My Notes.note', 3])
  assert.deepEqual(scanned.counts, { new: 2, changed: 0, unchanged: 0, blank: 1, skipped: 1 })
  assert.deepEqual(t.lines, ['my-notes: 3 pages | new 2 | changed 0 | unchanged 0 | blank 1 | skipped 1'])

  const picture = join(t.out, 'my-notes', 'p0001.png')
  assert.deepEqual(scanned.waiting, [{ notebook: 'my-notes', page: 1, page_id: 'A', created: '2026-05-01', status: 'unparsed', keywords: ['todo'], handwriting: 'hello', headings: [], tagged: [], links: [], picture }])
  assert.deepEqual([decodePng(readFileSync(picture)).width, decodePng(readFileSync(picture)).height], [40, 30])
  assert.deepEqual(JSON.parse(readFileSync(join(t.out, 'my-notes', 'p0001.json'), 'utf8')), { notebook: 'my-notes', page: 1, page_id: 'A', created: '2026-05-01', status: 'unparsed', keywords: ['todo'], handwriting: 'hello', headings: [], tagged: [], links: [] })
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
  scan(t.store, device, [t.write('k.note', [{ id: 'A', ink: 'aaaa', keywords: ['todo', 'café'] }, { id: 'B', ink: 'aaaa' }])], t.out, undefined, () => {})
  // sha256('aaaa' + '["todo", "café"]'), the list written as Python's json.dumps(..., ensure_ascii=False) writes it
  assert.deepEqual([t.read('k').pages.A.hash, t.read('k').pages.B.hash], ['c2eff028be17b2c7', 'aaaa'])
})

test('a second scan: unchanged pages are left alone, but a page still waiting is drawn again', () => {
  const t = setup()
  const pages = [{ id: 'A', ink: 'aaaa' }, { id: 'B', ink: 'bbbb' }]
  const path = t.write('n.note', pages)
  scan(t.store, device, [path], t.out, undefined, () => {})
  setStatus(t.store, 'n', ['2'], 'parsed')
  const [again] = scan(t.store, device, [path], join(t.root, 'out2'), undefined, () => {})
  assert.deepEqual(again.counts, { new: 0, changed: 0, unchanged: 2, blank: 0, skipped: 0 })
  assert.deepEqual(again.waiting.map((w) => [w.page, w.status]), [[1, 'unparsed']])
})

test('ink that differs on a page that was read is a change; a page that is gone is removed; pages keep their id when they move', () => {
  const t = setup()
  const path = t.write('n.note', [{ id: 'A', ink: 'a1' }, { id: 'B', ink: 'b1' }, { id: 'C', ink: 'c1' }])
  scan(t.store, device, [path], t.out, undefined, () => {})
  setStatus(t.store, 'n', ['A', 'C'], 'processed')
  t.write('n.note', [{ id: 'C', ink: 'c1' }, { id: 'A', ink: 'a2' }, { id: 'D', ink: 'd1' }])
  const [scanned] = scan(t.store, device, [path], t.out, undefined, () => {})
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
  scan(t.store, device, [t.write('old.note', [{ ink: 'x' }, { ink: 'y' }])], t.out, undefined, () => {})
  assert.deepEqual(Object.keys(t.read('old').pages), ['index-0', 'index-1'])
  assert.equal(t.read('old').pages['index-0'].created, undefined)
})

test('the status line counts pages by status and names the next ten to read', () => {
  const t = setup()
  scan(t.store, device, [t.write('a.note', Array.from({ length: 12 }, (_, i) => ({ id: `P${i}`, ink: `i${i}` }))), t.write('b.note', [{ id: 'X', ink: '' }])], t.out, undefined, () => {})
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
  scan(t.store, device, [t.write('a.note', [{ id: 'A', ink: 'a' }])], t.out, undefined, () => {})
  assert.throws(() => setStatus(t.store, 'a', ['1'], 'done'), (e: Error) => e instanceof Problem && e.message === 'status must be one of archived, blank, changed, parsed, processed, removed, skipped, unparsed')
  assert.throws(() => setStatus(t.store, 'a', ['9'], 'parsed'), /no page 9 in a/)
  assert.throws(() => setStatus(t.store, 'nope', ['1'], 'parsed'), /no state for nope/)
  assert.throws(() => status(t.store, 'nope'), Problem)
})

test('marks on a PDF are not a notebook: the file is skipped with a line saying what reads it', () => {
  const t = setup()
  assert.deepEqual(scan(t.store, device, [join(t.root, 'Proof.pdf.mark')], t.out, undefined, (l) => t.lines.push(l)), [])
  assert.deepEqual(t.lines, ['skip Proof.pdf.mark: marks on a PDF are read with freehand marks'])
})

test('a notebook\'s name becomes a short file name, and two that shorten the same each keep their own state', () => {
  assert.equal(slugify('My Notes (2026).note'), 'my-notes-2026')
  assert.equal(slugify('Ünïcode — ok.note'), 'n-code-ok')
  assert.equal(slugify('x'.repeat(80) + '.note').length, 60)
  const t = setup()
  scan(t.store, device, [t.write('Plan A.note', [{ id: 'A', ink: 'a' }]), t.write('plan-a.note', [{ id: 'B', ink: 'b' }])], t.out, undefined, () => {})
  assert.deepEqual([t.read('plan-a').source, t.read('plan-a-2').source], ['Plan A.note', 'plan-a.note'])
  assert.equal(t.store.slugFor('plan-a.note'), 'plan-a-2')
  assert.deepEqual(t.store.all().map((s) => s.slug), ['plan-a-2', 'plan-a'])
})

test('state is written with every character outside ASCII escaped, and files that start with _ are not notebooks', () => {
  assert.equal(stateJson({ source: 'Café ✦.note' }), '{\n  "source": "Caf\\u00e9 \\u2726.note"\n}\n')
  const t = setup()
  scan(t.store, device, [t.write('a.note', [{ id: 'A', ink: 'a' }])], t.out, undefined, () => {})
  writeFileSync(join(t.root, 'state', '_drive.json'), '{}')
  assert.deepEqual(t.store.all().map((s) => s.slug), ['a'])
  assert.deepEqual(new Store(join(t.root, 'missing')).all(), [])
})

test('a renamed notebook keeps its state: the device\'s id is the same and the old file is gone', () => {
  const t = setup()
  const pages = [{ id: 'A', ink: 'aaaa' }, { id: 'B', ink: 'bbbb' }]
  const old = t.write('Ideas.note', { id: 'F1', pages })
  scan(t.store, device, [old], t.out)
  setStatus(t.store, 'ideas', ['1'], 'processed')
  assert.equal(t.read('ideas').id, 'F1')
  assert.deepEqual(Object.keys(t.read('ideas')), ['freehand', 'slug', 'source', 'id', 'pages', 'scanned_at'])

  rmSync(old)
  const renamed = t.write('Better ideas.note', { id: 'F1', pages: [...pages, { id: 'C', ink: 'cccc' }] })
  const [scanned] = scan(t.store, device, [renamed], t.out, undefined, (l) => t.lines.push(l))
  assert.equal(scanned.notebook, 'ideas', 'the state keeps its name')
  assert.deepEqual(scanned.counts, { new: 1, changed: 0, unchanged: 2, blank: 0, skipped: 0 })
  assert.equal(t.lines[0], 'ideas: Ideas.note is now Better ideas.note: the same notebook, renamed')
  const state = t.read('ideas')
  assert.deepEqual([state.source, state.pages.A.status, state.pages.C.status], ['Better ideas.note', 'processed', 'unparsed'])
  assert.ok(!existsSync(join(t.root, 'state', 'better-ideas.json')))
  // and from then on it is found by its new name
  assert.equal(scan(t.store, device, [renamed], t.out)[0].notebook, 'ideas')
})

test('a copy of a notebook starts new: the one it was copied from is still there', () => {
  const t = setup()
  const pages = [{ id: 'A', ink: 'aaaa' }]
  const first = t.write('Ideas.note', { id: 'F1', pages })
  scan(t.store, device, [first], t.out)
  const copy = t.write('Ideas copy.note', { id: 'F1', pages })
  assert.equal(scan(t.store, device, [copy], t.out)[0].notebook, 'ideas-copy', 'the first is beside it')
  assert.equal(t.read('ideas').source, 'Ideas.note')

  // Scanned together, neither is the other renamed.
  const u = setup()
  const both = [u.write('One.note', { id: 'F1', pages }), u.write('Two.note', { id: 'F1', pages })]
  assert.deepEqual(scan(u.store, device, both, u.out).map((n) => n.notebook), ['one', 'two'])

  // A notebook with no id from the device is only ever known by its name.
  const v = setup()
  const was = v.write('Old.note', pages)
  scan(v.store, device, [was], v.out)
  rmSync(was)
  assert.equal(scan(v.store, device, [v.write('New.note', pages)], v.out)[0].notebook, 'new')
})

test('where notebooks are downloaded one at a time, the downloader\'s record says which files still exist', () => {
  const t = setup()
  const pages = [{ id: 'A', ink: 'aaaa' }]
  const first = t.write('Ideas.note', { id: 'F1', pages })
  scan(t.store, device, [first], t.out)
  rmSync(first) // a downloaded copy is deleted after each run: not being beside the next file says nothing
  const record = join(t.root, 'state', '_drive.json')

  writeFileSync(record, JSON.stringify({ d1: { name: 'Ideas.note', modifiedTime: 'x' }, d2: { name: 'Ideas copy.note', modifiedTime: 'x' } }))
  assert.equal(scan(t.store, device, [t.write('Ideas copy.note', { id: 'F1', pages })], t.out)[0].notebook, 'ideas-copy', 'Ideas.note is still in Drive: a copy')

  writeFileSync(record, JSON.stringify({ d1: { name: 'Thoughts.note', modifiedTime: 'x' }, d2: { name: 'Ideas copy.note', modifiedTime: 'x' } }))
  assert.equal(scan(t.store, device, [t.write('Thoughts.note', { id: 'F1', pages })], t.out)[0].notebook, 'ideas', 'Ideas.note is gone from Drive: renamed')
})

test('a heading gets a picture of its own, and keywords say where they were put', () => {
  const t = setup()
  const path = t.write('Plan.note', [{ id: 'A', ink: 'aaaa', headings: [{ level: 1, box: [5, 4, 15, 8] }, { level: 2, box: [5, 20, 15, 24] }], tagged: [{ keyword: 'todo', box: [1, 2, 3, 4] }], keywords: ['todo'] }])
  const [page] = scan(t.store, device, [path], t.out)[0].waiting
  const folder = join(t.out, 'plan')
  assert.deepEqual(page.headings, [{ level: 1, box: [5, 4, 15, 8], picture: join(folder, 'p0001-h1.png') }, { level: 2, box: [5, 20, 15, 24], picture: join(folder, 'p0001-h2.png') }])
  assert.deepEqual(page.tagged, [{ keyword: 'todo', box: [1, 2, 3, 4] }])
  const heading = decodePng(readFileSync(page.headings[1].picture))
  assert.deepEqual([heading.width, heading.height], [39, 30], 'the heading with room around it, kept on the page')
  assert.deepEqual(JSON.parse(readFileSync(join(folder, 'p0001.json'), 'utf8')).headings, page.headings)

  const small = crop(gray(100, 100, 7), [10, 20, 30, 50], 5)
  assert.deepEqual([small.width, small.height, small.data[0]], [30, 40, 7])
  assert.deepEqual([crop(gray(10, 10), [8, 8, 30, 30]).width, crop(gray(10, 10), [20, 20, 30, 30]).width], [2, 0], 'kept inside the picture')
})

test('--no-template draws the ink alone', () => {
  const t = setup()
  const path = t.write('Lined.note', [{ id: 'A', ink: 'aaaa' }])
  const top = (picture: string): number => decodePng(readFileSync(picture)).data[0]
  assert.equal(top(scan(t.store, device, [path], t.out)[0].waiting[0].picture), 0, 'the template\'s line')
  assert.equal(top(scan(t.store, device, [path], t.out, undefined, undefined, false)[0].waiting[0].picture), 255)
})

test('a link says where it goes: a page of this notebook, a page of another, a file, the web, or ids it can\'t place', () => {
  const t = setup()
  const other = t.write('Other.note', { id: 'F2', pages: [{ id: 'X', ink: 'xxxx' }, { id: 'Y', ink: 'yyyy' }] })
  scan(t.store, device, [other], t.out)
  const path = t.write('Links.note', { id: 'F1', pages: [
    { id: 'A', ink: 'aaaa', links: [
      { box: [1, 2, 3, 4], page: 'B' },
      { box: undefined, page: 'Y', notebook: 'F2' },
      { box: [1, 2, 3, 4], page: 'Z', notebook: 'F9' },
      { box: [1, 2, 3, 4], file: '/storage/Note/Other.note' },
      { box: [1, 2, 3, 4], file: '/storage/Document/book.pdf' },
      { box: [1, 2, 3, 4], url: 'https://example.com' },
    ] },
    { id: 'B', ink: 'bbbb' },
  ] })
  const [page] = scan(t.store, device, [path], t.out)[0].waiting
  assert.deepEqual(page.links, [
    { box: [1, 2, 3, 4], notebook: 'links', page: 2 },
    { box: null, notebook: 'other', page: 2 },
    { box: [1, 2, 3, 4], page_id: 'Z', notebook_id: 'F9' },
    { box: [1, 2, 3, 4], file: '/storage/Note/Other.note', notebook: 'other' },
    { box: [1, 2, 3, 4], file: '/storage/Document/book.pdf' },
    { box: [1, 2, 3, 4], url: 'https://example.com' },
  ])
  assert.doesNotMatch(readFileSync(join(t.root, 'state', 'links.json'), 'utf8'), /example\.com/, 'the state holds no link')
})

test('what a reader warns about is logged with the file\'s name', () => {
  const t = setup()
  scan(t.store, device, [t.write('New.note', { warn: 'newer than this knows', pages: [{ id: 'A', ink: 'aaaa' }] })], t.out, undefined, (l) => t.lines.push(l))
  assert.equal(t.lines[0], 'New.note: newer than this knows')
})

test('a notebook that cannot be read is said and left alone; the others are still scanned', () => {
  const dir = mkdtempSync(join(tmpdir(), 'freehand-notes-'))
  const store = new Store(mkdtempSync(join(tmpdir(), 'freehand-state-')))
  writeFileSync(join(dir, 'A.note'), JSON.stringify([{ ink: 'x' }]))
  writeFileSync(join(dir, 'Broken.note'), '') // a sync app's placeholder: not a notebook yet
  writeFileSync(join(dir, 'C.note'), JSON.stringify([{ ink: 'y' }, { ink: 'z' }]))
  const said: string[] = []
  const report = scan(store, device, ['A.note', 'Broken.note', 'C.note'].map((f) => join(dir, f)), mkdtempSync(join(tmpdir(), 'freehand-out-')), undefined, (l) => said.push(l))
  assert.deepEqual(report.map((r) => [r.notebook, r.pages, r.waiting.length, Boolean(r.problem)]), [['a', 1, 1, false], ['broken', 0, 0, true], ['c', 2, 2, false]])
  assert.ok(said.some((l) => /^Broken\.note: could not be read \(.+\)\. Nothing about it was recorded\.$/.test(l)), said.join('\n'))
  assert.ok(!store.load('broken'))
})
