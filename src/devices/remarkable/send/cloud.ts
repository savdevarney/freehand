/**
 * The reMarkable cloud, through its private sync protocol.
 *
 * THIS IS REVERSE-ENGINEERED. reMarkable publishes no API for it. What is here is written from the
 * open clients' code: ddvk/rmapi (Go) and SamMorrowDrums/remarkable-mcp (Python, MIT), whose
 * sync.py this follows closely. It can break whenever reMarkable changes the protocol (its writes
 * have broken before), and it has not been run against a real account: the first person with a
 * tablet is the first test. Using it probably needs the paid Connect plan.
 *
 * How it works, in short:
 *  - A device token comes from a one-time code (`registerDevice`); a short-lived user token comes
 *    from the device token (`renewToken`), and is renewed on a 401.
 *  - Everything is stored as blobs named by the sha256 of their bytes. A document is a small index
 *    blob listing its files (.content, .metadata, .pagedata, the .pdf, one .rm per inked page); the
 *    root is an index of documents. The server's pointer to the root has a generation number, and a
 *    new root is accepted only if you give the generation you read: optimistic concurrency.
 *  - Every write is therefore: upload blobs, then swap the root (`commit`, the one place that
 *    does it), retrying against a fresh root if someone else wrote first.
 */
import { createHash, randomUUID } from 'node:crypto'
import { PDFDocument } from 'pdf-lib'
import type { Store } from '../../../place.ts'
import { Tree, visibleName, type Node } from './tree.ts'

export const AUTH_HOST = 'https://webapp-prod.cloud.remarkable.engineering'
export const SYNC_HOST = 'https://internal.cloud.remarkable.com'
export const PAIRING_URL = 'https://my.remarkable.com/device/desktop/connect'

type Fetch = typeof globalThis.fetch

export interface CloudOptions {
  /** The long-lived token `registerDevice` gave. */
  deviceToken: string
  fetch?: Fetch
  authHost?: string
  syncHost?: string
  /** For tests: how a retry waits, a clock (ms), an id maker and a random in [0,1). */
  sleep?: (ms: number) => Promise<void>
  now?: () => number
  uuid?: () => string
  random?: () => number
  /** Tries for one request (default 3) and for winning the root swap (default 5). */
  attempts?: number
  rootAttempts?: number
  /** The base wait before a retry, in ms (default 2000). */
  retryDelayMs?: number
}

export class CloudWriteError extends Error {
  conflict = false
}

/** One line of an index: a file inside a document, or a document inside the root. */
export interface IndexEntry { hash: string; type: string; id: string; subfiles: number; size: number }

/** A document or folder, as its own index and .metadata say. */
export interface CloudDocument {
  id: string
  hash: string
  name: string
  type: string // "DocumentType" or "CollectionType"
  parent: string // '' for the top, 'trash' for deleted
  fileType: 'pdf' | 'epub' | 'notebook' | 'folder'
  /** Handwriting is in it: a .rm file for a page. */
  marked: boolean
  lastModified?: number
  files: IndexEntry[]
}

const RETRY_STATUS = new Set([429, 500, 502, 503, 504])
const MAX_WAIT_MS = 20_000
const SCHEMA_DOC = '3'
const SCHEMA_ROOT = '4' // the server turns away new schema-3 roots (remarkable-mcp)
const sleepFor = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const sha256 = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex')
const text = (s: string): Uint8Array => new TextEncoder().encode(s)

// CRC32C (Castagnoli): the blob store sits behind Google Cloud Storage, which wants a matching
// x-goog-hash on every upload. Node's zlib.crc32 is the other CRC (IEEE), so this is our own.
const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0x82f63b78 : c >>> 1
    t[i] = c >>> 0
  }
  return t
})()

export function crc32c(data: Uint8Array): number {
  let c = 0xffffffff
  for (const b of data) c = (c >>> 8) ^ CRC_TABLE[(c ^ b) & 0xff]
  return (c ^ 0xffffffff) >>> 0
}

/** The header value: `crc32c=` and the big-endian checksum in base64. */
export function crc32cHeader(data: Uint8Array): string {
  const out = Buffer.alloc(4)
  out.writeUInt32BE(crc32c(data))
  return `crc32c=${out.toString('base64')}`
}

/** A document index's hash: sha256 over the file hashes (as bytes), the files sorted by name (rmapi's HashEntries). */
export function hashEntries(files: Pick<IndexEntry, 'id' | 'hash'>[]): string {
  const h = createHash('sha256')
  for (const f of [...files].sort(byId)) h.update(Buffer.from(f.hash, 'hex'))
  return h.digest('hex')
}

const byId = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** An index, read: its lines after the schema line, each `hash:type:id:subfiles:size` (the root's schema 4 header line is skipped). */
export function parseIndex(body: Uint8Array): IndexEntry[] {
  const out: IndexEntry[] = []
  for (const line of new TextDecoder().decode(body).trim().split('\n').slice(1)) {
    const p = line.split(':')
    if (p.length < 5 || !/^[0-9a-f]{64}$/.test(p[0])) continue
    out.push({ hash: p[0], type: p[1], id: p[2], subfiles: Number(p[3]), size: Number(p[4]) })
  }
  return out
}

/** A document's index, as schema 3 writes it. */
export function serializeDocIndex(files: IndexEntry[]): Uint8Array {
  return text([SCHEMA_DOC, ...[...files].sort(byId).map((f) => `${f.hash}:0:${f.id}:0:${f.size}`)].join('\n') + '\n')
}

/** The root index, schema 4: a count-and-size line, then one line per document. */
export function serializeRootIndex(entries: IndexEntry[]): Uint8Array {
  const ordered = [...entries].sort(byId)
  const total = ordered.reduce((n, e) => n + e.size, 0)
  return text([SCHEMA_ROOT, `0:.:${ordered.length}:${total}`, ...ordered.map((e) => `${e.hash}:0:${e.id}:${e.subfiles}:${e.size}`)].join('\n') + '\n')
}

/**
 * Trades a one-time code for a device token. The code is single-use and short-lived. Nothing from
 * the answer is put in an error: it is the token when it works.
 */
export async function registerDevice(code: string, opts: { fetch?: Fetch; authHost?: string; uuid?: () => string } = {}): Promise<string> {
  const clean = code.trim()
  if (!clean) throw new Error(`no one-time code given; get one at ${PAIRING_URL}`)
  let res: Response
  try {
    res = await (opts.fetch ?? globalThis.fetch)(`${opts.authHost ?? AUTH_HOST}/token/json/2/device/new`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      // "desktop-linux" is what remarkable-mcp sends and the server accepts; other values may not be.
      body: JSON.stringify({ code: clean, deviceDesc: 'desktop-linux', deviceID: (opts.uuid ?? randomUUID)() }),
    })
  } catch {
    throw new Error("can't reach the reMarkable cloud to pair; check the internet connection")
  }
  const token = (await res.text().catch(() => '')).trim()
  if (res.status !== 200 || !token) {
    throw new Error(`pairing failed (HTTP ${res.status}): the code may have expired, been used already or been mistyped. Get a new one at ${PAIRING_URL}`)
  }
  return token
}

export class RemarkableCloud {
  private deviceToken: string
  private userToken = ''
  private fetchImpl: Fetch
  private authHost: string
  private syncHost: string
  private sleep: (ms: number) => Promise<void>
  private now: () => number
  private uuid: () => string
  private random: () => number
  private attempts: number
  private rootAttempts: number
  private retryDelayMs: number
  private blobs = new Map<string, Uint8Array>() // content-addressed, so it can never be stale

  constructor(o: CloudOptions) {
    if (!o.deviceToken) throw new Error('no device token: pair with a one-time code first')
    this.deviceToken = o.deviceToken
    this.fetchImpl = o.fetch ?? globalThis.fetch
    this.authHost = o.authHost ?? AUTH_HOST
    this.syncHost = o.syncHost ?? SYNC_HOST
    this.sleep = o.sleep ?? sleepFor
    this.now = o.now ?? Date.now
    this.uuid = o.uuid ?? randomUUID
    this.random = o.random ?? Math.random
    this.attempts = Math.max(1, o.attempts ?? 3)
    this.rootAttempts = Math.max(1, o.rootAttempts ?? 5)
    this.retryDelayMs = o.retryDelayMs ?? 2000
  }

  /** Whatever goes into an error never holds a token. */
  private safe(s: string): string {
    let out = s
    for (const t of [this.deviceToken, this.userToken]) if (t) out = out.split(t).join('[token]')
    return out
  }

  private backoff(attempt: number): number {
    return this.random() * Math.min(this.retryDelayMs * 2 ** attempt, MAX_WAIT_MS) // full jitter
  }

  /** Retry-After, in ms, as seconds or as a date; null if absent or unusable. Capped. */
  private retryAfter(res: Response): number | null {
    const h = res.headers.get('retry-after')
    if (h === null) return null
    let secs = Number(h)
    if (!Number.isFinite(secs) || h.trim() === '') secs = (Date.parse(h) - this.now()) / 1000
    if (!Number.isFinite(secs) || secs < 0) return null
    return Math.min(secs * 1000, MAX_WAIT_MS)
  }

  /** One request, trying again on a busy or failing server (429, 5xx, no connection), waiting as the server says. */
  private async send(method: string, url: string, init: { headers?: Record<string, string>; body?: BodyInit } = {}): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const last = attempt >= this.attempts - 1
      let res: Response
      try {
        res = await this.fetchImpl(url, { method, ...init })
      } catch {
        if (last) throw new Error(`can't reach the reMarkable cloud (${method} ${new URL(url).pathname})`)
        await this.sleep(this.backoff(attempt))
        continue
      }
      if (RETRY_STATUS.has(res.status) && !last) {
        const wait = this.retryAfter(res) ?? this.backoff(attempt)
        await res.arrayBuffer().catch(() => undefined)
        await this.sleep(wait)
        continue
      }
      return res
    }
  }

  /** A fresh user token from the device token. */
  async renewToken(): Promise<void> {
    const res = await this.send('POST', `${this.authHost}/token/json/2/user/new`, { headers: { authorization: `Bearer ${this.deviceToken}` } })
    const token = (await res.text().catch(() => '')).trim()
    if (res.status !== 200 || !token) {
      throw new Error(`the reMarkable cloud would not renew the sign-in (HTTP ${res.status}); pair again with a new one-time code from ${PAIRING_URL}`)
    }
    this.userToken = token
  }

  /** An authorised request to the sync host; on a 401 it renews the user token once and tries again. */
  private async call(method: string, path: string, init: { headers?: Record<string, string>; body?: BodyInit } = {}): Promise<Response> {
    if (!this.userToken) await this.renewToken()
    const go = (): Promise<Response> => this.send(method, `${this.syncHost}${path}`, { ...init, headers: { ...init.headers, authorization: `Bearer ${this.userToken}` } })
    let res = await go()
    if (res.status === 401) {
      await this.renewToken()
      res = await go()
    }
    return res
  }

  private async fail(what: string, res: Response): Promise<never> {
    const body = this.safe((await res.text().catch(() => '')).slice(0, 200).replace(/\s+/g, ' '))
    throw new CloudWriteError(`${what} (HTTP ${res.status}${body ? `: ${body}` : ''})`)
  }

  /** A blob by hash. */
  async getBlob(hash: string, filename: string): Promise<Uint8Array> {
    const cached = this.blobs.get(hash)
    if (cached) return cached
    const res = await this.call('GET', `/sync/v3/files/${hash}`, { headers: { 'rm-filename': filename } })
    if (!res.ok) await this.fail(`couldn't fetch ${filename}`, res)
    const body = new Uint8Array(await res.arrayBuffer())
    if (body.length <= 4 * 1024 * 1024) this.blobs.set(hash, body)
    return body
  }

  /** Uploads bytes under a hash (sha256 of the bytes, or of the file hashes for a document index). */
  private async putBlob(body: Uint8Array, hash: string, filename: string, contentType = 'application/octet-stream'): Promise<void> {
    const res = await this.call('PUT', `/sync/v3/files/${hash}`, {
      headers: { 'rm-filename': filename, 'x-goog-hash': crc32cHeader(body), 'content-type': contentType },
      body: body as BodyInit,
    })
    if (!res.ok) await this.fail(`couldn't upload ${filename}`, res)
    this.blobs.set(hash, body)
  }

  /** A file of a document: uploaded, and its line for the document's index. */
  async putFile(body: Uint8Array, filename: string): Promise<IndexEntry> {
    const hash = sha256(body)
    await this.putBlob(body, hash, filename)
    return { hash, type: '0', id: filename, subfiles: 0, size: body.length }
  }

  /** A document's index: uploaded, and its line for the root. */
  async putDocIndex(docId: string, files: IndexEntry[]): Promise<IndexEntry> {
    const hash = hashEntries(files)
    await this.putBlob(serializeDocIndex(files), hash, `${docId}.docSchema`)
    return { hash, type: '0', id: docId, subfiles: files.length, size: files.reduce((n, f) => n + f.size, 0) }
  }

  /** The root's hash and generation; an account with nothing yet may have no root (404): then there is nothing in it. */
  async readRoot(): Promise<{ entries: IndexEntry[]; generation: number }> {
    const res = await this.call('GET', '/sync/v4/root')
    if (res.status === 404) return { entries: [], generation: 0 } // unverified: an account that never synced
    if (!res.ok) await this.fail("couldn't read the document list", res)
    const root = (await res.json().catch(() => null)) as { hash?: unknown; generation?: unknown } | null
    if (!root || typeof root.hash !== 'string') throw new CloudWriteError('the reMarkable cloud answered with something that is not a root: the protocol may have changed')
    return { entries: parseIndex(await this.getBlob(root.hash, 'root.docSchema')), generation: typeof root.generation === 'number' ? root.generation : 0 }
  }

  /**
   * The one way anything is written. `mutate` gets the root's documents and returns what the root
   * should hold; it may upload blobs on the way (they are named by their content, so doing it twice
   * is harmless). The new root is accepted only if no one has written since it was read: on a
   * conflict (409, 412 or 428) the root is read again and `mutate` runs again, up to `rootAttempts`
   * times. So `mutate` must make the same choices each time it runs (ids made beforehand).
   */
  async commit(mutate: (entries: IndexEntry[]) => Promise<IndexEntry[]>): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      const { entries, generation } = await this.readRoot()
      const body = serializeRootIndex(await mutate([...entries]))
      const hash = sha256(body)
      await this.putBlob(body, hash, 'root.docSchema', 'text/plain; charset=UTF-8')
      const res = await this.call('PUT', '/sync/v3/root', { headers: { 'rm-filename': 'roothash', 'content-type': 'application/json' }, body: JSON.stringify({ broadcast: true, hash, generation }) })
      if (res.status === 409 || res.status === 412 || res.status === 428) {
        await res.arrayBuffer().catch(() => undefined)
        if (attempt + 1 >= this.rootAttempts) throw new CloudWriteError(`someone else kept changing the reMarkable's documents; gave up after ${this.rootAttempts} tries`)
        await this.sleep(this.backoff(attempt))
        continue
      }
      if (!res.ok) await this.fail("couldn't save the new document list", res)
      const done = (await res.json().catch(() => null)) as { hash?: unknown } | null
      if (!done || done.hash !== hash) throw new CloudWriteError('the reMarkable cloud did not take the new document list as sent')
      return
    }
  }

  // --- Reading ---

  /** Every document and folder, not the trash. */
  async listDocuments(): Promise<CloudDocument[]> {
    const { entries } = await this.readRoot()
    const out: (CloudDocument | null)[] = new Array(entries.length).fill(null)
    let next = 0
    const worker = async (): Promise<void> => {
      for (let i = next++; i < entries.length; i = next++) {
        out[i] = await this.loadDocument(entries[i]).catch(() => null) // a document that can't be read is left out, not fatal
      }
    }
    await Promise.all(Array.from({ length: Math.min(8, entries.length) }, worker))
    return out.filter((d): d is CloudDocument => !!d && d.parent !== 'trash')
  }

  private async loadDocument(entry: IndexEntry): Promise<CloudDocument | null> {
    const files = parseIndex(await this.getBlob(entry.hash, `${entry.id}.docSchema`))
    const meta = files.find((f) => f.id.endsWith('.metadata'))
    const m = meta ? (JSON.parse(new TextDecoder().decode(await this.getBlob(meta.hash, meta.id))) as Record<string, unknown>) : {}
    if (m.deleted === true) return null
    const type = typeof m.type === 'string' ? m.type : 'DocumentType'
    const ext = (e: string): boolean => files.some((f) => f.id === `${entry.id}.${e}`)
    return {
      id: entry.id, hash: entry.hash, name: typeof m.visibleName === 'string' ? m.visibleName : entry.id, type,
      parent: typeof m.parent === 'string' ? m.parent : '',
      fileType: type === 'CollectionType' ? 'folder' : ext('pdf') ? 'pdf' : ext('epub') ? 'epub' : 'notebook',
      marked: files.some((f) => f.id.endsWith('.rm')),
      ...(m.lastModified !== undefined && Number.isFinite(Number(m.lastModified)) ? { lastModified: Number(m.lastModified) } : {}),
      files,
    }
  }

  /** All the files of a document, by name ("<id>.content", "<id>/<page id>.rm", ...). */
  async downloadDocument(docId: string): Promise<Map<string, Uint8Array>> {
    const entry = (await this.readRoot()).entries.find((e) => e.id === docId)
    if (!entry) throw new CloudWriteError(`no document ${docId} on the reMarkable`)
    const out = new Map<string, Uint8Array>()
    for (const f of parseIndex(await this.getBlob(entry.hash, `${docId}.docSchema`))) out.set(f.id, await this.getBlob(f.hash, f.id))
    return out
  }

  /** The PDF a document was made from, without any ink (the ink is in the .rm files of downloadDocument). */
  async downloadPdf(docId: string): Promise<Uint8Array> {
    const files = await this.downloadDocument(docId)
    const pdf = files.get(`${docId}.pdf`)
    if (!pdf) throw new CloudWriteError(`document ${docId} has no PDF (it may be a notebook or an ebook)`)
    return pdf
  }

  // --- Building what a write puts in the root (call these inside `commit`'s mutate) ---

  private stamp(): string { return String(this.now()) }

  /** A new PDF document: its four files and its index. Returns its line for the root. */
  async buildPdfDocument(id: string, pdf: Uint8Array, name: string, parent = ''): Promise<IndexEntry> {
    const pages = await pageCount(pdf)
    const now = this.stamp()
    const content = {
      coverPageNumber: -1, documentMetadata: {}, dummyDocument: false, extraMetadata: {}, fileType: 'pdf', fontName: '', formatVersion: 1,
      lineHeight: -1, margins: 100, orientation: 'portrait', pageCount: pages, pageTags: [], pages: Array.from({ length: pages }, () => this.uuid()), tags: [], textScale: 1,
    }
    const metadata = {
      createdTime: now, deleted: false, lastModified: now, lastOpened: now, lastOpenedPage: 0, metadatamodified: false, modified: false, new: false,
      parent, pinned: false, source: '', synced: false, type: 'DocumentType', version: 1, visibleName: name,
    }
    const files = [
      await this.putFile(text(json(content)), `${id}.content`),
      await this.putFile(text(json(metadata)), `${id}.metadata`),
      await this.putFile(text('Blank\n'.repeat(pages) || '\n'), `${id}.pagedata`),
      await this.putFile(pdf, `${id}.pdf`),
    ]
    return this.putDocIndex(id, files)
  }

  /** A new folder: one .metadata file. */
  async buildFolder(id: string, name: string, parent = ''): Promise<IndexEntry> {
    const now = this.stamp()
    const metadata = { createdTime: now, lastModified: now, new: false, parent, pinned: false, source: '', type: 'CollectionType', visibleName: name }
    return this.putDocIndex(id, [await this.putFile(text(json(metadata)), `${id}.metadata`)])
  }

  /**
   * A document with a new PDF, its other files kept, for the root. The page ids in .content are
   * kept, which is what ties the writer's ink to pages: the same page count keeps every mark where
   * it was. UNVERIFIED on a real tablet whether the device then redraws the new pages under the
   * old ink (it should: the ink belongs to the page id, not the PDF's bytes). A different page count
   * drops page ids from the end or adds new ones (see `withPageCount`); how the tablet treats that
   * for the newer `cPages` format is a guess, and the ink on a dropped page stays in the document
   * but has no page to show on.
   */
  async buildReplacement(entry: IndexEntry, pdf: Uint8Array): Promise<IndexEntry> {
    const id = entry.id
    const files = parseIndex(await this.getBlob(entry.hash, `${id}.docSchema`))
    const at = (ext: string): IndexEntry | undefined => files.find((f) => f.id === `${id}.${ext}`)
    const pages = await pageCount(pdf)
    const swap = async (ext: string, body: Uint8Array): Promise<void> => {
      const made = await this.putFile(body, `${id}.${ext}`)
      const i = files.findIndex((f) => f.id === made.id)
      if (i >= 0) files[i] = made
      else files.push(made)
    }
    await swap('pdf', pdf)
    const contentFile = at('content')
    const content = contentFile ? (JSON.parse(new TextDecoder().decode(await this.getBlob(contentFile.hash, contentFile.id))) as Record<string, unknown>) : {}
    const was = pagesIn(content)
    if (was !== pages) {
      await swap('content', text(json(withPageCount(content, pages, this.uuid))))
      await swap('pagedata', text('Blank\n'.repeat(pages) || '\n'))
    }
    const metaFile = at('metadata')
    if (metaFile) {
      const meta = JSON.parse(new TextDecoder().decode(await this.getBlob(metaFile.hash, metaFile.id))) as Record<string, unknown>
      await swap('metadata', text(json(touched(meta, this.stamp()))))
    }
    return this.putDocIndex(id, files)
  }

  /**
   * A copy of a whole document (its ink too) under a new id, name and folder: what keeping a marked
   * copy means here, where the marks are in the document and not in a file beside it.
   */
  async buildCopy(entry: IndexEntry, newId: string, name: string, parent: string): Promise<IndexEntry> {
    const files: IndexEntry[] = []
    for (const f of parseIndex(await this.getBlob(entry.hash, `${entry.id}.docSchema`))) {
      const filename = f.id.startsWith(entry.id) ? newId + f.id.slice(entry.id.length) : f.id
      let body = await this.getBlob(f.hash, f.id)
      if (filename === `${newId}.metadata`) {
        const now = this.stamp()
        body = text(json({ ...(JSON.parse(new TextDecoder().decode(body)) as object), visibleName: name, parent, createdTime: now, lastModified: now, version: 1, metadatamodified: false }))
      }
      files.push(await this.putFile(body, filename))
    }
    return this.putDocIndex(newId, files)
  }

  // --- Writing, whole ---

  /** Adds a PDF as a new document in a folder ('' is the top). Returns its id. */
  async uploadPdf(pdf: Uint8Array, name: string, parent = ''): Promise<string> {
    const id = this.uuid()
    await this.commit(async (entries) => [...entries, await this.buildPdfDocument(id, pdf, name, parent)])
    return id
  }

  /** Makes a folder. Returns its id. */
  async makeFolder(name: string, parent = ''): Promise<string> {
    const id = this.uuid()
    await this.commit(async (entries) => [...entries, await this.buildFolder(id, name, parent)])
    return id
  }

  /** Puts a new PDF in a document, keeping its page ids (so its ink stays where it was, if the page count is the same). */
  async replacePdf(docId: string, pdf: Uint8Array): Promise<void> {
    await this.commit(async (entries) => replaceEntry(entries, docId, await this.buildReplacement(find(entries, docId), pdf)))
  }
}

const json = (o: unknown): string => JSON.stringify(sorted(o))
function sorted(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sorted)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)]))
  return v
}

async function pageCount(pdf: Uint8Array): Promise<number> {
  try {
    return (await PDFDocument.load(pdf, { ignoreEncryption: true, updateMetadata: false })).getPageCount()
  } catch {
    throw new CloudWriteError("that doesn't open as a PDF")
  }
}

function find(entries: IndexEntry[], id: string): IndexEntry {
  const e = entries.find((x) => x.id === id)
  if (!e) throw new CloudWriteError(`no document ${id} on the reMarkable`)
  return e
}

const replaceEntry = (entries: IndexEntry[], id: string, next: IndexEntry): IndexEntry[] => entries.map((e) => (e.id === id ? next : e))

/** The page count a .content says it has: the newer cPages list, the older pages list, or pageCount. */
function pagesIn(content: Record<string, unknown>): number {
  const c = (content.cPages as { pages?: unknown[] } | undefined)?.pages
  if (Array.isArray(c)) return c.length
  if (Array.isArray(content.pages)) return content.pages.length
  return typeof content.pageCount === 'number' ? content.pageCount : 0
}

/**
 * .content with `n` pages: ids dropped from the end, or new ones added at the end. For the older
 * flat `pages` list that is certain. For the newer `cPages` list, an added page needs a position
 * string (`idx.value`) that sorts after the last one; appending a letter to the last one's is a
 * guess from how those strings look, not something verified.
 */
export function withPageCount(content: Record<string, unknown>, n: number, uuid: () => string): Record<string, unknown> {
  const out: Record<string, unknown> = { ...content, pageCount: n }
  const grow = <T>(list: T[], make: (last: T | undefined) => T): T[] => {
    const next = list.slice(0, n)
    while (next.length < n) next.push(make(next[next.length - 1]))
    return next
  }
  if (Array.isArray(content.pages)) out.pages = grow(content.pages as string[], () => uuid())
  const cp = content.cPages as { pages?: { id: string; idx?: { timestamp?: string; value?: string } }[] } | undefined
  if (cp && Array.isArray(cp.pages)) {
    out.cPages = { ...cp, pages: grow(cp.pages, (last) => ({ id: uuid(), idx: { timestamp: last?.idx?.timestamp ?? '1:2', value: `${last?.idx?.value ?? 'ba'}a` } })) }
  }
  return out
}

/** A .metadata after a change: its version up and its time now, so the tablet takes it. */
function touched(meta: Record<string, unknown>, now: string): Record<string, unknown> {
  const v = Number(meta.version)
  return { ...meta, version: Number.isFinite(v) ? v + 1 : 1, lastModified: now, metadatamodified: true }
}

// --- The Store ---

type Op =
  | { op: 'folder'; id: string; name: string; parent: string }
  | { op: 'create'; id: string; name: string; parent: string; pdf: Uint8Array }
  | { op: 'replace'; id: string; pdf: Uint8Array }
  | { op: 'copy'; from: string; id: string; name: string; parent: string }

const MARKS = 'marks:'

/**
 * src/place.ts's Store over the cloud. Its calls are synchronous, the cloud's are not, so: the
 * Store reads from a listing taken when it was made (`CloudStore.load`), and what it is told to
 * write is held and sent together, in order, in one root swap by `flush()`. Call `flush()` after
 * `placeEntry` (and `load` again for the next batch). A folder is a document id, or a path from the
 * top ("/", "/Freehand/proofs"); a path's missing folders are made.
 *
 * What differs from a folder on disk: a document shows without ".pdf" ("Reading.pdf" is a document
 * called "Reading"); ink is inside the document, so `Reading.pdf.mark` is the document's ink and
 * copying it along with the PDF is one copy of the whole document; replacing the PDF keeps the ink
 * (see RemarkableCloud.buildReplacement).
 */
export class CloudStore implements Store<string, string, Uint8Array> {
  private ops: Op[] = []

  private cloud: RemarkableCloud
  private tree: Tree
  private uuid: () => string

  private constructor(cloud: RemarkableCloud, tree: Tree, uuid: () => string) {
    this.cloud = cloud
    this.tree = tree
    this.uuid = uuid
  }

  static async load(cloud: RemarkableCloud, uuid: () => string = randomUUID): Promise<CloudStore> {
    return CloudStore.from(cloud, await cloud.listDocuments(), uuid)
  }

  static from(cloud: RemarkableCloud, docs: CloudDocument[], uuid: () => string = randomUUID): CloudStore {
    return new CloudStore(cloud, new Tree(docs.map((d): Node => ({
      id: d.id, name: d.name, parent: d.parent, kind: d.fileType === 'folder' ? 'folder' : d.fileType === 'pdf' ? 'pdf' : 'other', marked: d.marked,
    }))), uuid)
  }

  private makeFolder = (parent: string, name: string): Node => {
    const n: Node = { id: this.uuid(), name, parent, kind: 'folder', marked: false }
    this.tree.add(n)
    this.ops.push({ op: 'folder', id: n.id, name, parent })
    return n
  }

  folder(id: string): string { return this.tree.folder(id, this.makeFolder) }

  child(folder: string, name: string): string {
    if (!name || name.includes('/')) throw new Error(`not a folder name: ${name}`)
    return (this.tree.folderNamed(folder, name) ?? this.makeFolder(folder, name)).id
  }

  file(folder: string, name: string): string | null {
    const mark = /^(.*\.pdf)\.mark$/i.exec(name)
    if (mark) {
      const d = this.tree.pdfNamed(folder, mark[1])
      return d?.marked ? MARKS + d.id : null
    }
    return this.tree.pdfNamed(folder, name)?.id ?? null
  }

  idOf(file: string): string { return file }

  create(folder: string, name: string, pdf: Uint8Array): string {
    const shown = visibleName(name)
    if (this.tree.pdfNamed(folder, name)) throw new Error(`"${shown}" is already in that folder on the reMarkable`)
    const id = this.uuid()
    this.tree.add({ id, name: shown, parent: folder, kind: 'pdf', marked: false })
    this.ops.push({ op: 'create', id, name: shown, parent: folder, pdf })
    return id
  }

  replace(file: string, pdf: Uint8Array): string {
    if (file.startsWith(MARKS) || !this.tree.get(file)) throw new Error(`no document ${file} to replace`)
    this.ops.push({ op: 'replace', id: file, pdf })
    return file
  }

  copy(file: string, to: string, name: string): void {
    if (file.startsWith(MARKS)) return // the ink goes with the document: the copy of the PDF is the copy of both
    const from = this.tree.get(file)
    if (!from) throw new Error(`no document ${file} to copy`)
    if (/\.mark$/i.test(name)) return
    const id = this.uuid()
    this.tree.add({ id, name: visibleName(name), parent: to, kind: 'pdf', marked: from.marked })
    this.ops.push({ op: 'copy', from: file, id, name: visibleName(name), parent: to })
  }

  /** Writes everything held: uploads the blobs, then one root swap (retried on a conflict). */
  async flush(): Promise<void> {
    if (!this.ops.length) return
    const ops = this.ops
    await this.cloud.commit(async (entries) => {
      let list = entries
      for (const o of ops) {
        if (o.op === 'folder') list = [...list, await this.cloud.buildFolder(o.id, o.name, o.parent)]
        else if (o.op === 'create') list = [...list, await this.cloud.buildPdfDocument(o.id, o.pdf, o.name, o.parent)]
        else if (o.op === 'replace') list = replaceEntry(list, o.id, await this.cloud.buildReplacement(find(list, o.id), o.pdf))
        else list = [...list, await this.cloud.buildCopy(find(list, o.from), o.id, o.name, o.parent)]
      }
      return list
    })
    this.ops = []
  }
}
