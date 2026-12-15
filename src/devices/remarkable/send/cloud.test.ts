import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { PDFDocument } from 'pdf-lib'
import { placeEntry, type PaperEntry, type Roots } from '../../../place.ts'
import {
  CloudStore, CloudWriteError, RemarkableCloud, crc32c, crc32cHeader, hashEntries, parseIndex, registerDevice, serializeDocIndex, withPageCount, type IndexEntry,
} from './cloud.ts'

/** The store's name for a document's own ink: `<pdf>.mark`. */
const marks = (pdf: string): string[] => [`${pdf}.mark`]

const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex')
const bytes = (s: string): Uint8Array => new TextEncoder().encode(s)
const str = (b: Uint8Array): string => new TextDecoder().decode(b)

async function pdfOf(pages: number): Promise<Uint8Array> {
  const d = await PDFDocument.create()
  for (let i = 0; i < pages; i++) d.addPage([432, 576])
  return d.save()
}

/** The cloud as a fake: blobs by hash, one root with a generation, and a log of what was asked. */
class FakeCloud {
  blobs = new Map<string, { body: Uint8Array; filename: string }>()
  root: { hash: string; generation: number } | null = null
  log: { method: string; path: string; headers: Headers }[] = []
  userTokens = 0
  staleUserTokens = new Set<string>()
  failNext: { status: number; headers?: Record<string, string>; body?: string }[] = []
  beforeRootPut: (() => void) | null = null
  conflicts = 0 // answer this many root puts with 412
  rootPuts = 0
  seq = 0

  constructor() { this.setRoot([]) }

  entries(): IndexEntry[] { return this.root ? parseIndex(this.blobs.get(this.root.hash)!.body) : [] }

  setRoot(entries: IndexEntry[]): void {
    const total = entries.reduce((n, e) => n + e.size, 0)
    const body = bytes(['4', `0:.:${entries.length}:${total}`, ...entries.map((e) => `${e.hash}:0:${e.id}:${e.subfiles}:${e.size}`)].join('\n') + '\n')
    const hash = sha(body)
    this.blobs.set(hash, { body, filename: 'root.docSchema' })
    this.root = { hash, generation: (this.root?.generation ?? 0) + 1 }
  }

  /** A document put in the cloud directly, as another device would. */
  seed(id: string, files: Record<string, string>): void {
    const entries: IndexEntry[] = Object.entries(files).map(([name, content]) => {
      const body = bytes(content)
      const hash = sha(body)
      this.blobs.set(hash, { body, filename: name })
      return { hash, type: '0', id: name, subfiles: 0, size: body.length }
    })
    const docHash = hashEntries(entries)
    this.blobs.set(docHash, { body: serializeDocIndex(entries), filename: `${id}.docSchema` })
    this.setRoot([...this.entries(), { hash: docHash, type: '0', id, subfiles: entries.length, size: entries.reduce((n, e) => n + e.size, 0) }])
  }

  seedMeta(id: string, name: string, parent: string, extra: Record<string, string> = {}, type = 'DocumentType'): void {
    this.seed(id, { [`${id}.metadata`]: JSON.stringify({ visibleName: name, parent, type, version: 3, lastModified: '1' }), ...extra })
  }

  /** Reads one document's files back out of the fake, by name. */
  files(id: string): Record<string, Uint8Array> {
    const e = this.entries().find((x) => x.id === id)
    assert.ok(e, `document ${id} is in the root`)
    return Object.fromEntries(parseIndex(this.blobs.get(e.hash)!.body).map((f) => [f.id, this.blobs.get(f.hash)!.body]))
  }

  fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(input))
    const method = init.method ?? 'GET'
    const headers = new Headers(init.headers)
    this.log.push({ method, path: url.pathname, headers })
    const fail = this.failNext.shift()
    if (fail) return new Response(fail.body ?? '', { status: fail.status, headers: fail.headers })
    if (url.pathname === '/token/json/2/device/new') return new Response('DEVICE-TOKEN-SECRET', { status: 200 })
    if (url.pathname === '/token/json/2/user/new') {
      assert.equal(headers.get('authorization'), 'Bearer DEVICE-TOKEN-SECRET')
      return new Response(`user-${++this.userTokens}`, { status: 200 })
    }
    const auth = headers.get('authorization') ?? ''
    if (!auth.startsWith('Bearer user-') || this.staleUserTokens.has(auth.slice(7))) return new Response('', { status: 401 })
    if (url.pathname === '/sync/v4/root' && method === 'GET') return Response.json({ hash: this.root!.hash, generation: this.root!.generation })
    if (url.pathname === '/sync/v3/root' && method === 'PUT') {
      this.rootPuts++
      this.beforeRootPut?.()
      this.beforeRootPut = null
      const body = JSON.parse(String(init.body)) as { hash: string; generation: number; broadcast: boolean }
      assert.ok(this.blobs.has(body.hash), 'the new root is uploaded before it is made the root')
      if (this.conflicts > 0) { this.conflicts--; this.root!.generation++; return new Response('', { status: 412 }) }
      if (body.generation !== this.root!.generation) return new Response('', { status: 412 })
      this.root = { hash: body.hash, generation: body.generation + 1 }
      return Response.json({ hash: body.hash, generation: this.root.generation })
    }
    const m = /^\/sync\/v3\/files\/([0-9a-f]{64})$/.exec(url.pathname)
    if (m && method === 'GET') {
      const b = this.blobs.get(m[1])
      return b ? new Response(b.body as BodyInit) : new Response('missing', { status: 404 })
    }
    if (m && method === 'PUT') {
      const body = init.body as Uint8Array
      const filename = headers.get('rm-filename') ?? ''
      assert.equal(headers.get('x-goog-hash'), crc32cHeader(body), `crc32c of ${filename}`)
      if (filename.endsWith('.docSchema') && filename !== 'root.docSchema') {
        assert.equal(m[1], hashEntries(parseIndex(body)), `${filename} is named by the hash of its entries`)
      } else {
        assert.equal(m[1], sha(body), `${filename} is named by its sha256`)
      }
      this.blobs.set(m[1], { body, filename })
      return new Response('', { status: 200 })
    }
    return new Response('unknown route', { status: 404 })
  }

  client(over: Partial<ConstructorParameters<typeof RemarkableCloud>[0]> = {}): RemarkableCloud {
    return new RemarkableCloud({
      deviceToken: 'DEVICE-TOKEN-SECRET', fetch: this.fetch as typeof fetch, sleep: async () => {}, retryDelayMs: 1, random: () => 0.5,
      now: () => 1_700_000_000_000, uuid: () => `id-${++this.seq}`, ...over,
    })
  }
}

test('crc32c is the Castagnoli checksum, in the header the blob store wants', () => {
  assert.equal(crc32c(bytes('123456789')), 0xe3069283) // the standard check value
  assert.equal(crc32c(new Uint8Array()), 0)
  assert.equal(crc32cHeader(bytes('123456789')), 'crc32c=4waSgw==')
})

test('pairing: one POST of the code, a device description and an id; the answer is the token', async () => {
  const fake = new FakeCloud()
  let seen: { url: string; body: Record<string, string>; method: string } | null = null
  const token = await registerDevice(' abcd1234 ', {
    uuid: () => 'device-1',
    fetch: (async (url: string, init: RequestInit) => { seen = { url, method: String(init.method), body: JSON.parse(String(init.body)) }; return fake.fetch(url, init) }) as typeof fetch,
  })
  assert.equal(token, 'DEVICE-TOKEN-SECRET')
  assert.deepEqual(seen, { url: 'https://webapp-prod.cloud.remarkable.engineering/token/json/2/device/new', method: 'POST', body: { code: 'abcd1234', deviceDesc: 'desktop-linux', deviceID: 'device-1' } })
  await assert.rejects(registerDevice('  '), /no one-time code/)
})

test('a failed pairing says what to do, and quotes nothing the server said', async () => {
  const failing = (async () => new Response('secret-in-body', { status: 400 })) as typeof fetch
  await assert.rejects(registerDevice('x', { fetch: failing }), (e: Error) => /HTTP 400/.test(e.message) && /my\.remarkable\.com\/device\/desktop\/connect/.test(e.message) && !e.message.includes('secret-in-body'))
})

test('the user token comes from the device token, goes on every sync call, and is renewed on a 401', async () => {
  const fake = new FakeCloud()
  const cloud = fake.client()
  await cloud.listDocuments()
  assert.equal(fake.userTokens, 1)
  assert.ok(fake.log.filter((r) => r.path.startsWith('/sync/')).every((r) => r.headers.get('authorization') === 'Bearer user-1'))
  fake.staleUserTokens.add('user-1')
  await cloud.listDocuments()
  assert.equal(fake.userTokens, 2, 'renewed once')
  assert.equal(fake.log.at(-1)?.headers.get('authorization'), 'Bearer user-2')
})

test('a busy server is waited for as long as it says (Retry-After), then tried again; a few tries and it gives up', async () => {
  const fake = new FakeCloud()
  const waits: number[] = []
  const cloud = fake.client({ sleep: async (ms) => { waits.push(ms) } })
  await cloud.listDocuments() // gets the user token first
  fake.failNext.push({ status: 429, headers: { 'retry-after': '3' } }, { status: 503 })
  await cloud.listDocuments()
  assert.equal(waits[0], 3000)
  assert.equal(waits[1], 0.5 * Math.min(1 * 2 ** 1, 20_000), 'no header: jittered backoff')
  fake.failNext.push({ status: 500 }, { status: 500 }, { status: 500 })
  await assert.rejects(cloud.listDocuments(), /HTTP 500/)
})

test('a new PDF is four files, named and hashed as the cloud wants, in a document index in the root', async () => {
  const fake = new FakeCloud()
  const pdf = await pdfOf(3)
  const id = await fake.client().uploadPdf(pdf, 'Reading', 'folder-1')
  assert.equal(id, 'id-1')
  const entry = fake.entries().find((e) => e.id === id)!
  assert.ok(entry)
  const files = parseIndex(fake.blobs.get(entry.hash)!.body)
  assert.deepEqual(files.map((f) => f.id).sort(), [`${id}.content`, `${id}.metadata`, `${id}.pagedata`, `${id}.pdf`])
  for (const f of files) {
    const blob = fake.blobs.get(f.hash)!
    assert.equal(f.hash, sha(blob.body))
    assert.equal(f.size, blob.body.length)
  }
  assert.equal(entry.hash, hashEntries(files))
  assert.equal(entry.subfiles, 4)
  const got = fake.files(id)
  assert.deepEqual(got[`${id}.pdf`], pdf)
  const content = JSON.parse(str(got[`${id}.content`]))
  assert.equal(content.fileType, 'pdf')
  assert.equal(content.pageCount, 3)
  assert.equal(content.pages.length, 3)
  assert.equal(new Set(content.pages).size, 3, 'a page id each')
  assert.equal(str(got[`${id}.pagedata`]), 'Blank\nBlank\nBlank\n')
  const meta = JSON.parse(str(got[`${id}.metadata`]))
  assert.equal(meta.visibleName, 'Reading')
  assert.equal(meta.parent, 'folder-1')
  assert.equal(meta.type, 'DocumentType')
  assert.equal(meta.lastModified, '1700000000000')
  assert.equal(fake.root!.generation, 2, 'the root was swapped once')
})

test('a folder is one .metadata file of type CollectionType', async () => {
  const fake = new FakeCloud()
  const cloud = fake.client()
  const f = await cloud.makeFolder('Freehand')
  const docs = await cloud.listDocuments()
  assert.deepEqual(docs.map((d) => [d.id, d.name, d.fileType, d.parent]), [[f, 'Freehand', 'folder', '']])
  assert.deepEqual(Object.keys(fake.files(f)), [`${f}.metadata`])
})

test('the root swap goes again on a generation conflict, with a fresh root and the same ids, and nothing the other writer added is lost', async () => {
  const fake = new FakeCloud()
  fake.beforeRootPut = () => fake.seedMeta('someone-else', 'Theirs', '') // another device writes between the read and the put
  const id = await fake.client().uploadPdf(await pdfOf(1), 'Mine')
  assert.equal(fake.rootPuts, 2)
  assert.deepEqual(fake.entries().map((e) => e.id).sort(), [id, 'someone-else'].sort())
  const puts = fake.log.filter((r) => r.method === 'PUT' && r.path === '/sync/v3/root')
  assert.equal(puts.length, 2)
})

test('the root swap gives up after a bounded number of conflicts, and says so', async () => {
  const fake = new FakeCloud()
  fake.conflicts = 99
  await assert.rejects(fake.client({ rootAttempts: 3 }).uploadPdf(await pdfOf(1), 'Mine'), (e: Error) => e instanceof CloudWriteError && /gave up after 3 tries/.test(e.message))
  assert.equal(fake.rootPuts, 3)
  assert.equal(fake.entries().length, 0, 'nothing half-written into the root')
})

test('replacing a PDF keeps its page ids and its ink when the page count is the same', async () => {
  const fake = new FakeCloud()
  const content = { fileType: 'pdf', pageCount: 2, pages: ['p1', 'p2'] }
  fake.seedMeta('doc', 'Reading', '', { 'doc.content': JSON.stringify(content), 'doc.pdf': 'old pdf', 'doc.pagedata': 'Blank\nBlank\n', 'doc/p1.rm': 'ink one' })
  const next = await pdfOf(2)
  await fake.client().replacePdf('doc', next)
  const got = fake.files('doc')
  assert.deepEqual(got['doc.pdf'], next)
  assert.deepEqual(JSON.parse(str(got['doc.content'])), content, '.content is as it was')
  assert.equal(str(got['doc/p1.rm']), 'ink one')
  const meta = JSON.parse(str(got['doc.metadata']))
  assert.equal(meta.version, 4)
  assert.equal(meta.metadatamodified, true)
  assert.equal(meta.visibleName, 'Reading')
})

test('a different page count drops or adds page ids at the end (the older pages list, and the newer cPages, which is a guess)', async () => {
  let n = 0
  const uuid = (): string => `new-${++n}`
  assert.deepEqual(withPageCount({ pages: ['a', 'b', 'c'] }, 2, uuid).pages, ['a', 'b'])
  assert.deepEqual(withPageCount({ pages: ['a'] }, 3, uuid).pages, ['a', 'new-1', 'new-2'])
  const c = withPageCount({ cPages: { pages: [{ id: 'a', idx: { timestamp: '1:2', value: 'ba' } }] } }, 2, uuid) as { pageCount: number; cPages: { pages: { id: string }[] } }
  assert.deepEqual(c.cPages.pages.map((p) => p.id), ['a', 'new-3'])
  assert.equal(c.pageCount, 2)

  const fake = new FakeCloud()
  fake.seedMeta('doc', 'Reading', '', { 'doc.content': JSON.stringify({ pages: ['p1'], pageCount: 1 }), 'doc.pdf': 'old' })
  await fake.client().replacePdf('doc', await pdfOf(2))
  const got = fake.files('doc')
  assert.equal(JSON.parse(str(got['doc.content'])).pages.length, 2)
  assert.equal(JSON.parse(str(got['doc.content'])).pages[0], 'p1')
  assert.equal(str(got['doc.pagedata']), 'Blank\nBlank\n')
})

test("a document's files come back by name, and its PDF without ink", async () => {
  const fake = new FakeCloud()
  fake.seedMeta('doc', 'Notes', '', { 'doc.pdf': 'the pdf', 'doc/p1.rm': 'ink' })
  const cloud = fake.client()
  const files = await cloud.downloadDocument('doc')
  assert.deepEqual([...files.keys()].sort(), ['doc.metadata', 'doc.pdf', 'doc/p1.rm'])
  assert.equal(str(await cloud.downloadPdf('doc')), 'the pdf')
  const [d] = await cloud.listDocuments()
  assert.deepEqual([d.name, d.fileType, d.marked], ['Notes', 'pdf', true])
  await assert.rejects(cloud.downloadPdf('nope'), /no document nope/)
})

test('trashed and deleted documents are not listed', async () => {
  const fake = new FakeCloud()
  fake.seedMeta('a', 'Kept', '')
  fake.seedMeta('b', 'Trashed', 'trash')
  fake.seed('c', { 'c.metadata': JSON.stringify({ visibleName: 'Gone', deleted: true, type: 'DocumentType' }) })
  assert.deepEqual((await fake.client().listDocuments()).map((d) => d.name), ['Kept'])
})

test('errors from the cloud never hold a token', async () => {
  const fake = new FakeCloud()
  const cloud = fake.client()
  await cloud.listDocuments()
  fake.failNext.push({ status: 400, body: 'bad request for user-1 and DEVICE-TOKEN-SECRET' })
  await assert.rejects(cloud.listDocuments(), (e: Error) => /HTTP 400/.test(e.message) && !/user-1|DEVICE-TOKEN-SECRET/.test(e.message))
})

// --- The Store passes cli/place.test.ts's rules ---

const roots: Roots = { documents: '/Documents', copies: '/Documents/study', proofs: '/Documents/proofs', kept: '/freehand/kept' }
const entry = (mode: 'copy' | 'proof', setting: 'documents' | 'copies' | 'proofs', under: string[], name: string, over: Partial<PaperEntry> = {}): PaperEntry => ({
  file: '001.pdf', source: 'notes: a.md', mode, path: `x/${name}`, folder: { path: '', id: '', setting }, under, name, ...over,
})

async function place(fake: FakeCloud, e: PaperEntry, pdf: Uint8Array, opts: { ours?: (id: string) => boolean; last?: string | null; stamp?: string } = {}): Promise<ReturnType<typeof placeEntry>> {
  const store = await CloudStore.load(fake.client())
  const placed = placeEntry(store, e, pdf, roots, opts.stamp ?? '2026-12-14T100000', () => opts.last ?? null, opts.ours ?? (() => false), marks)
  await store.flush()
  return placed
}

const tree = async (fake: FakeCloud): Promise<string[]> => {
  const docs = await fake.client().listDocuments()
  const path = (d: { parent: string; name: string }): string => (d.parent ? `${path(docs.find((x) => x.id === d.parent)!)}/${d.name}` : d.name)
  return docs.map((d) => `${path(d)}${d.fileType === 'folder' ? '/' : ''}`).sort()
}

test('store: a proof is a new document in its folder, made along the way; a proof already there is kept as it is', async () => {
  const fake = new FakeCloud()
  const pdf = await pdfOf(1)
  const first = await place(fake, entry('proof', 'proofs', [], 'plan - proof 1.pdf'), pdf)
  assert.equal(first.created, true)
  assert.deepEqual(await tree(fake), ['Documents/', 'Documents/proofs/', 'Documents/proofs/plan - proof 1'])
  const before = fake.root!.generation

  // Marked since: it is the same document still, and nothing is written.
  const again = await place(fake, entry('proof', 'proofs', [], 'plan - proof 1.pdf'), pdf)
  assert.equal(again.already, true)
  assert.equal(again.fileId, first.fileId)
  assert.equal(fake.root!.generation, before)

  // The same words as the last proof: not sent as another round.
  const same = await place(fake, entry('proof', 'proofs', [], 'plan - proof 2.pdf', { fingerprint: 'abc' }), pdf, { last: 'abc' })
  assert.equal(same.unchanged, true)
  assert.equal(fake.root!.generation, before)
})

test('store: a copy goes in its folder, under folders below it; made once, rewritten after, and the same copy twice changes nothing', async () => {
  const fake = new FakeCloud()
  const e = entry('copy', 'documents', ['study', 'freehand'], 'Start local.pdf')
  const one = await place(fake, e, await pdfOf(1))
  assert.equal(one.created, true)
  assert.deepEqual(await tree(fake), ['Documents/', 'Documents/study/', 'Documents/study/freehand/', 'Documents/study/freehand/Start local'])

  const generation = fake.root!.generation
  const unchanged = await place(fake, { ...e, fingerprint: 'f1' }, await pdfOf(1), { ours: () => true, last: 'f1' })
  assert.equal(unchanged.unchanged, true)
  assert.equal(fake.root!.generation, generation)

  const two = await place(fake, e, await pdfOf(2), { ours: (id) => id === one.fileId })
  assert.equal(two.fileId, one.fileId, 'the same document, so the tablet keeps its marks')
  assert.equal(JSON.parse(str(fake.files(one.fileId)[`${one.fileId}.content`])).pageCount, 2)
})

test('store: a copy with marks is kept, ink and all, before it is rewritten; the marks stay on the new pages', async () => {
  const fake = new FakeCloud()
  fake.seedMeta('d0', 'Documents', '', {}, 'CollectionType')
  fake.seedMeta('d1', 'study', 'd0', {}, 'CollectionType')
  fake.seedMeta('doc', 'Reading', 'd1', { 'doc.content': JSON.stringify({ pages: ['p1'], pageCount: 1 }), 'doc.pdf': 'old', 'doc/p1.rm': 'ink' })
  const placed = await place(fake, entry('copy', 'copies', [], 'Reading.pdf'), await pdfOf(1), { ours: (id) => id === 'doc' })
  assert.equal(placed.kept, 'kept/Reading/2026-12-14T100000')
  assert.equal(str(fake.files('doc')['doc/p1.rm']), 'ink', 'the ink is still in the document')
  assert.notEqual(str(fake.files('doc')['doc.pdf']), 'old')
  const docs = await fake.client().listDocuments()
  const kept = docs.find((d) => d.name === 'Reading' && d.id !== 'doc')!
  assert.ok(kept, 'a copy was kept')
  assert.equal(kept.marked, true)
  assert.equal(str(fake.files(kept.id)[`${kept.id}.pdf`]), 'old', 'the kept copy has the old PDF')
  assert.equal(str(fake.files(kept.id)[`${kept.id}/p1.rm`]), 'ink')
  assert.equal((await tree(fake)).includes('freehand/kept/Reading/2026-12-14T100000/Reading'), true)
})

test('store: a copy without ink is rewritten and nothing is kept', async () => {
  const fake = new FakeCloud()
  fake.seedMeta('d0', 'Documents', '', {}, 'CollectionType')
  fake.seedMeta('d1', 'study', 'd0', {}, 'CollectionType')
  fake.seedMeta('doc', 'Plain', 'd1', { 'doc.pdf': 'old' })
  const placed = await place(fake, entry('copy', 'copies', [], 'Plain.pdf'), await pdfOf(1), { ours: () => true })
  assert.equal(placed.kept, false)
  assert.equal((await tree(fake)).some((p) => p.startsWith('freehand')), false)
})

test("store: a PDF Freehand didn't place is never replaced: the copy goes beside it as (2), and is found again after", async () => {
  const fake = new FakeCloud()
  fake.seedMeta('d0', 'Documents', '', {}, 'CollectionType')
  fake.seedMeta('d1', 'study', 'd0', {}, 'CollectionType')
  fake.seedMeta('mine', 'Reading', 'd1', { 'mine.pdf': "the person's own", 'mine/p1.rm': 'their ink' })
  const first = await place(fake, entry('copy', 'copies', [], 'Reading.pdf'), await pdfOf(1), { ours: () => false })
  assert.equal(first.renamed, 'Reading (2).pdf')
  assert.equal(str(fake.files('mine')['mine.pdf']), "the person's own")
  const second = await place(fake, entry('copy', 'copies', [], 'Reading.pdf'), await pdfOf(2), { ours: (id) => id === first.fileId })
  assert.equal(second.renamed, 'Reading (2).pdf')
  assert.equal(second.fileId, first.fileId)
  assert.equal(str(fake.files('mine')['mine.pdf']), "the person's own")
  assert.deepEqual((await tree(fake)).filter((p) => p.startsWith('Documents/study/') && !p.endsWith('/')), ['Documents/study/Reading', 'Documents/study/Reading (2)'])
})

test('store: unsafe names and folders are refused', async () => {
  const fake = new FakeCloud()
  await assert.rejects(place(fake, entry('copy', 'copies', ['..'], 'x.pdf'), new Uint8Array()), /not a folder path/)
  await assert.rejects(place(fake, entry('copy', 'copies', [], 'x.txt'), new Uint8Array()), /not a PDF name/)
  const store = await CloudStore.load(fake.client())
  assert.throws(() => store.folder('no-such-id'), /no folder with id/)
  assert.throws(() => store.child('', 'a/b'), /not a folder name/)
})

test('store: all of a batch goes in one root swap; a conflict repeats it whole without making anything twice', async () => {
  const fake = new FakeCloud()
  const store = await CloudStore.load(fake.client())
  const pdf = await pdfOf(1)
  const proofs = store.folder('/Documents/proofs')
  store.create(proofs, 'a - proof 1.pdf', pdf)
  store.create(proofs, 'b - proof 1.pdf', pdf)
  fake.beforeRootPut = () => fake.seedMeta('other', 'Other', '')
  await store.flush()
  assert.equal(fake.rootPuts, 2)
  assert.deepEqual(await tree(fake), ['Documents/', 'Documents/proofs/', 'Documents/proofs/a - proof 1', 'Documents/proofs/b - proof 1', 'Other'])
  await store.flush() // nothing left held: no more writes
  assert.equal(fake.rootPuts, 2)
})
