/** A fake of reMarkable's cloud, for tests: blobs by hash, one root with a generation, and a log of what was asked. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { RemarkableCloud, crc32cHeader, hashEntries, parseIndex, serializeDocIndex, type IndexEntry } from '../cloud.ts'

export const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex')
export const bytes = (s: string): Uint8Array => new TextEncoder().encode(s)

export class FakeCloud {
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
