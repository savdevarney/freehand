import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PDFDocument } from 'pdf-lib'
import { placeEntry, type PaperEntry, type Roots } from '../../../place.ts'
import {
  CloudStore, CloudWriteError, crc32c, crc32cHeader, hashEntries, parseIndex, registerDevice, withPageCount,
} from './cloud.ts'
import { FakeCloud, bytes, sha } from './fixtures/fake-cloud.ts'

/** The store's name for a document's own ink: `<pdf>.mark`. */
const marks = (pdf: string): string[] => [`${pdf}.mark`]

const str = (b: Uint8Array): string => new TextDecoder().decode(b)

async function pdfOf(pages: number): Promise<Uint8Array> {
  const d = await PDFDocument.create()
  for (let i = 0; i < pages; i++) d.addPage([432, 576])
  return d.save()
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
  const kept = docs.find((d) => d.name === 'Reading' && d.id !== 'doc' && d.fileType !== 'folder')! // not the kept/Reading folder, which has the same name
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
