import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { placeEntry, type PaperEntry, type Roots } from '../../../place.ts'
import { DEFAULT_USB_HOST, RemarkableUsb, UsbStore } from './usb.ts'

/** The store's name for a document's own ink: `<pdf>.mark`. */
const marks = (pdf: string): string[] => [`${pdf}.mark`]

/** The tablet's USB web page as a fake, on 127.0.0.1. */
const seen: { method: string; url: string; type: string; body: Buffer }[] = []
let busy = 0 // answer this many GETs with 408 first
const listing: Record<string, unknown[]> = {
  '/documents/': [
    { ID: 'f1', VissibleName: 'Books', Type: 'CollectionType', ModifiedClient: '2026-12-01T10:00:00Z' },
    { ID: 'd1', VissibleName: 'Notes', Type: 'DocumentType', fileType: 'notebook' },
    { ID: 'd2', VissibleName: 'Reading', Type: 'DocumentType', fileType: 'pdf' },
  ],
  '/documents/f1': [{ ID: 'd3', VissibleName: 'Deep', Type: 'DocumentType', fileType: 'pdf' }],
}

const read = (req: IncomingMessage): Promise<Buffer> => new Promise((resolve) => {
  const chunks: Buffer[] = []
  req.on('data', (c: Buffer) => chunks.push(c))
  req.on('end', () => resolve(Buffer.concat(chunks)))
})

const server = createServer(async (req, res) => {
  const body = await read(req)
  const url = req.url ?? ''
  seen.push({ method: req.method ?? '', url, type: req.headers['content-type'] ?? '', body })
  if (req.method === 'GET' && busy > 0) { busy--; res.statusCode = 408; res.end(); return }
  if (req.method === 'GET' && listing[url]) { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(listing[url])); return }
  if (req.method === 'GET' && url === '/download/d2/rmdoc') { res.end(Buffer.from('PK-rmdoc')); return }
  if (req.method === 'GET' && url === '/download/d2/pdf') { res.end(Buffer.from('%PDF-with-ink')); return }
  if (req.method === 'POST' && url === '/upload') { res.end('Upload successful'); return }
  res.statusCode = 404
  res.end()
})
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
after(() => { server.close() })
const host = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
const usb = (): RemarkableUsb => new RemarkableUsb({ host, sleep: async () => {} })

test('the default host is the tablet at 10.11.99.1; a host that is not an address is refused', () => {
  assert.equal(DEFAULT_USB_HOST, 'http://10.11.99.1')
  assert.equal(new RemarkableUsb().host, 'http://10.11.99.1')
  assert.equal(new RemarkableUsb({ host: 'http://remarkable.local/' }).host, 'http://remarkable.local')
  assert.throws(() => new RemarkableUsb({ host: 'file:///etc/passwd' }), /not a host address/)
})

test('the listing walks the folders: ids, names (VissibleName), types and parents', async () => {
  seen.length = 0
  const all = await usb().list()
  assert.deepEqual(all.map((e) => [e.id, e.name, e.type, e.parent, e.fileType]), [
    ['f1', 'Books', 'CollectionType', '', undefined], ['d1', 'Notes', 'DocumentType', '', 'notebook'], ['d2', 'Reading', 'DocumentType', '', 'pdf'], ['d3', 'Deep', 'DocumentType', 'f1', 'pdf'],
  ])
  assert.deepEqual(seen.map((s) => `${s.method} ${s.url}`), ['GET /documents/', 'GET /documents/f1'])
  assert.equal(await usb().ping(), true)
  assert.equal(await new RemarkableUsb({ host: 'http://127.0.0.1:1' }).ping(), false)
})

test('downloads: the rmdoc archive and the drawn PDF; an unknown id is an error naming the status, not a crash', async () => {
  const u = usb()
  assert.equal(Buffer.from(await u.downloadRmdoc('d2')).toString(), 'PK-rmdoc')
  assert.equal(Buffer.from(await u.downloadPdf('d2')).toString(), '%PDF-with-ink')
  await assert.rejects(u.downloadPdf('nope'), /answered 404 for GET \/download\/nope\/pdf/)
})

test('a busy tablet (408 on a GET) is tried again, a few times', async () => {
  busy = 2
  assert.equal((await usb().listFolder('')).length, 3)
  busy = 3
  await assert.rejects(usb().listFolder(''), /answered 408/)
  busy = 0
})

test("an unreachable tablet says what to check, and an upload that isn't a PDF is refused before anything is sent", async () => {
  await assert.rejects(new RemarkableUsb({ host: 'http://127.0.0.1:1' }).list(), /Settings > Storage > USB web interface/)
  seen.length = 0
  await assert.rejects(usb().uploadPdf(new Uint8Array(), 'notes.txt'), /not a PDF name/)
  assert.equal(seen.length, 0)
})

test('upload: one multipart POST /upload with a "file" part named for the PDF, typed application/pdf, holding the bytes', async () => {
  seen.length = 0
  await usb().uploadPdf(new TextEncoder().encode('%PDF-1.7 hello'), '../evil/Proof - 1.pdf')
  assert.equal(seen.length, 1)
  assert.equal(seen[0].method, 'POST')
  assert.equal(seen[0].url, '/upload')
  assert.match(seen[0].type, /^multipart\/form-data; boundary=/)
  const text = seen[0].body.toString('latin1')
  assert.match(text, /Content-Disposition: form-data; name="file"; filename="Proof - 1\.pdf"/)
  assert.match(text, /Content-Type: application\/pdf/)
  assert.ok(text.includes('%PDF-1.7 hello'))
})

// --- The Store, as far as the page goes ---

const roots: Roots = { documents: 'f1', copies: 'f1', proofs: '', kept: 'f1' }
const entry = (mode: 'copy' | 'proof', name: string, over: Partial<PaperEntry> = {}): PaperEntry => ({
  file: '001.pdf', source: 'a.md', mode, path: name, folder: { path: '', id: '', setting: mode === 'proof' ? 'proofs' : 'copies' }, under: [], name, ...over,
})
const none = (): string | null => null

test('store: a proof at the top level is uploaded on flush; one already there is kept as it is', async () => {
  seen.length = 0
  const store = await UsbStore.load(usb())
  const pdf = new TextEncoder().encode('%PDF proof')
  assert.deepEqual(placeEntry(store, entry('proof', 'plan - proof 1.pdf', { folder: { path: '/', id: '/' } }), pdf, roots, 's', none, () => false, marks), { fileId: 'usb:plan - proof 1.pdf', created: true })
  assert.equal(seen.filter((s) => s.method === 'POST').length, 0, 'nothing is sent until flush')
  await store.flush()
  assert.equal(seen.filter((s) => s.method === 'POST').length, 1)
  await store.flush()
  assert.equal(seen.filter((s) => s.method === 'POST').length, 1, 'and once')

  // A proof by a name that is on the tablet already: kept.
  const again = placeEntry(store, entry('proof', 'Reading.pdf', { folder: { path: '/', id: '/' } }), pdf, roots, 's', none, () => false, marks)
  assert.deepEqual(again, { fileId: 'd2', already: true })
})

test("store: what the page can't do is said, naming what to use", async () => {
  const store = await UsbStore.load(usb())
  const pdf = new Uint8Array()
  // A folder the tablet has is found by its id or its path; one it hasn't can't be made.
  assert.equal(store.folder('f1'), 'f1')
  assert.equal(store.folder('/Books'), 'f1')
  assert.equal(store.child('', 'Books'), 'f1')
  assert.throws(() => store.child('', 'Proofs'), /can't make one.*cloud/)
  assert.throws(() => store.folder('/Nope'), /no folder "Nope"/)
  assert.throws(() => store.folder('zzz'), /no folder with id/)
  // Uploads land at the top level.
  assert.throws(() => store.create('f1', 'x - proof 1.pdf', pdf), /only add a PDF at the top level.*cloud/)
  // A reading copy that is already there can't be replaced, and can't be kept first.
  assert.throws(() => store.replace(), /can't replace.*cloud/)
  assert.throws(() => store.copy(), /can't copy.*cloud/)
  assert.throws(() => placeEntry(store, entry('copy', 'Reading.pdf', { folder: { path: '/', id: '/' } }), pdf, roots, 's', none, () => true, marks), /can't replace/)
  // The same name twice would make a second document beside the first.
  store.create('', 'Fresh.pdf', pdf)
  assert.throws(() => store.create('', 'Fresh.pdf', pdf), /already on the reMarkable/)
  // Ink lives inside the document, not in a .mark file.
  assert.equal(store.file('', 'Reading.pdf.mark'), null)
})
