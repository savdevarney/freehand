/**
 * The reMarkable's USB web page: Settings > Storage > USB web interface, then the tablet answers
 * at http://10.11.99.1 over the cable. The tablet's own feature (no subscription, no developer
 * mode), but a small one, and its routes are not documented: the shapes here are from
 * SamMorrowDrums/remarkable-mcp (MIT), written from its code and not yet tried on a tablet.
 *
 *   GET  /documents/          the top level, as JSON: [{ ID, VissibleName (sic), Type, ... }]
 *   GET  /documents/<id>      the contents of a folder
 *   GET  /download/<id>/rmdoc the document as the tablet keeps it (a zip), ink included (firmware 3.9+)
 *   GET  /download/<id>/pdf   the document drawn to a PDF, ink included
 *   POST /upload              a multipart form with a "file" part; the document lands at the top level
 *
 * What the page can't do, and so the Store says so: make a folder, put a document in one, or
 * replace one. For those use the cloud (cloud.ts).
 */
import type { Store } from '../../../place.ts'
import { Tree, visibleName, type Node } from './tree.ts'

export const DEFAULT_USB_HOST = 'http://10.11.99.1'

type Fetch = typeof globalThis.fetch

export interface UsbOptions {
  host?: string
  fetch?: Fetch
  timeoutMs?: number
  /** For tests: how a retry waits. */
  sleep?: (ms: number) => Promise<void>
}

/** One folder or document as the page lists it. */
export interface UsbEntry {
  id: string
  name: string
  type: string // "DocumentType" or "CollectionType"
  parent: string // '' for the top
  fileType?: string // "pdf", "epub" or "notebook", when the tablet says
  modified?: string
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export class RemarkableUsb {
  readonly host: string
  private fetchImpl: Fetch
  private timeoutMs: number
  private sleep: (ms: number) => Promise<void>

  constructor(opts: UsbOptions = {}) {
    const host = (opts.host ?? DEFAULT_USB_HOST).replace(/\/+$/, '')
    if (!/^https?:\/\/[^/\s]+$/.test(host)) throw new Error(`not a host address (like ${DEFAULT_USB_HOST}): ${host}`)
    this.host = host
    this.fetchImpl = opts.fetch ?? globalThis.fetch
    this.timeoutMs = opts.timeoutMs ?? 10_000
    this.sleep = opts.sleep ?? wait
  }

  private async request(method: 'GET' | 'POST', path: string, body?: FormData, timeoutMs = this.timeoutMs): Promise<Response> {
    // The tablet's page sometimes answers a GET with 408 when it is busy: the reference client tries again, so do we.
    for (let attempt = 0; ; attempt++) {
      let res: Response
      try {
        res = await this.fetchImpl(`${this.host}${path}`, { method, body, signal: AbortSignal.timeout(timeoutMs) })
      } catch {
        throw new Error(`can't reach the reMarkable's USB web page at ${this.host}. Check that the cable is in, the tablet is on and unlocked, and Settings > Storage > USB web interface is switched on`)
      }
      if (res.status === 408 && method === 'GET' && attempt < 2) {
        await res.arrayBuffer().catch(() => undefined)
        await this.sleep(250 * 2 ** attempt)
        continue
      }
      if (!res.ok) throw new Error(`the reMarkable's USB web page answered ${res.status} for ${method} ${path}`)
      return res
    }
  }

  /** Whether the page answers. */
  async ping(): Promise<boolean> {
    try {
      await this.request('GET', '/documents/')
      return true
    } catch {
      return false
    }
  }

  /** One folder's contents ('' for the top). */
  async listFolder(folderId = ''): Promise<UsbEntry[]> {
    const res = await this.request('GET', `/documents/${encodeURIComponent(folderId)}`)
    const body: unknown = await res.json().catch(() => { throw new Error('the reMarkable\'s USB web page did not answer with a list of documents') })
    if (!Array.isArray(body)) throw new Error('the reMarkable\'s USB web page did not answer with a list of documents')
    return body.map((e: Record<string, unknown>) => ({
      id: String(e.ID ?? ''),
      name: String(e.VissibleName ?? e.ID ?? ''),
      type: String(e.Type ?? 'DocumentType'),
      parent: folderId,
      ...(typeof e.fileType === 'string' ? { fileType: e.fileType } : {}),
      ...(typeof e.ModifiedClient === 'string' ? { modified: e.ModifiedClient } : {}),
    })).filter((e) => e.id)
  }

  /** Every folder and document, walking down through the folders. */
  async list(): Promise<UsbEntry[]> {
    const all: UsbEntry[] = []
    const queue = ['']
    const seen = new Set<string>()
    while (queue.length) {
      const folder = queue.shift() as string
      if (seen.has(folder)) continue
      seen.add(folder)
      for (const e of await this.listFolder(folder)) {
        all.push(e)
        if (e.type === 'CollectionType') queue.push(e.id)
      }
    }
    return all
  }

  /** The document as the tablet keeps it: a zip with its PDF, pages and ink (firmware 3.9 and later). */
  async downloadRmdoc(id: string): Promise<Uint8Array> {
    return new Uint8Array(await (await this.request('GET', `/download/${encodeURIComponent(id)}/rmdoc`, undefined, 120_000)).arrayBuffer())
  }

  /** The document drawn to a PDF by the tablet, its handwriting on the pages. */
  async downloadPdf(id: string): Promise<Uint8Array> {
    return new Uint8Array(await (await this.request('GET', `/download/${encodeURIComponent(id)}/pdf`, undefined, 120_000)).arrayBuffer())
  }

  /** Puts a PDF at the top level. The tablet names the document from the file name. */
  async uploadPdf(pdf: Uint8Array, fileName: string): Promise<void> {
    const name = (fileName.split(/[\\/]/).pop() ?? '').trim()
    if (!/\.pdf$/i.test(name) || name.length <= 4) throw new Error(`not a PDF name: ${fileName}`)
    const form = new FormData()
    form.append('file', new Blob([pdf as BlobPart], { type: 'application/pdf' }), name) // the part says it is a PDF: the page wants that
    await this.request('POST', '/upload', form, 120_000)
  }
}

/** The tree the page shows, for a Store to read. */
function treeOf(entries: UsbEntry[]): Tree {
  return new Tree(entries.map((e): Node => ({
    id: e.id, name: e.name, parent: e.parent,
    kind: e.type === 'CollectionType' ? 'folder' : (e.fileType ?? '') === 'pdf' ? 'pdf' : 'other',
    marked: false, // the page's list doesn't say whether a PDF has ink
  })))
}

const USE_CLOUD = 'send through the reMarkable cloud for that ("remarkable": { "send": "cloud" } in settings.json, after `freehand remarkable pair`)'

/**
 * src/place.ts's Store over the USB web page, as far as the page goes. Reads come from a listing
 * taken when it was made; a `create` is held until `flush()` sends it. The page can only add a PDF
 * at the top level, so a Store that is asked for anything else says so:
 *   - `child` of a folder that isn't there: the page can't make folders;
 *   - `create` in a folder: uploads land at the top level;
 *   - `replace`, `copy`: the page can't change or copy a document.
 * A proof is always a new file, so proofs at the top level work; a reading copy works the first
 * time, and a second time says it can't replace the first.
 */
export class UsbStore implements Store<string, string, Uint8Array> {
  private pending: { name: string; pdf: Uint8Array }[] = []

  private usb: RemarkableUsb
  private tree: Tree

  private constructor(usb: RemarkableUsb, tree: Tree) {
    this.usb = usb
    this.tree = tree
  }

  static async load(usb: RemarkableUsb): Promise<UsbStore> {
    return new UsbStore(usb, treeOf(await usb.list()))
  }

  /** For tests and callers that already have a listing. */
  static from(usb: RemarkableUsb, entries: UsbEntry[]): UsbStore {
    return new UsbStore(usb, treeOf(entries))
  }

  folder(id: string): string { return this.tree.folder(id) }

  child(folder: string, name: string): string {
    const found = this.tree.folderNamed(folder, name)
    if (found) return found.id
    throw new Error(`there is no folder "${name}" on the reMarkable, and the USB web page can't make one: make it on the tablet, or ${USE_CLOUD}`)
  }

  file(folder: string, name: string): string | null {
    if (/\.mark$/i.test(name)) return null // the tablet keeps ink inside the document, not in a file beside it
    return this.tree.pdfNamed(folder, name)?.id ?? null
  }

  idOf(file: string): string { return file }

  create(folder: string, name: string, pdf: Uint8Array): string {
    if (folder !== '') throw new Error(`the USB web page can only add a PDF at the top level, not inside a folder: ${USE_CLOUD}, or move it on the tablet`)
    const shown = visibleName(name)
    if (this.tree.pdfNamed('', name) || this.pending.some((p) => p.name === name)) throw new Error(`"${shown}" is already on the reMarkable, and the USB web page would add a second one beside it`)
    this.pending.push({ name, pdf })
    this.tree.add({ id: `usb:${name}`, name: shown, parent: '', kind: 'pdf', marked: false })
    return `usb:${name}`
  }

  replace(): string {
    throw new Error(`the USB web page can't replace a document that is already on the reMarkable: ${USE_CLOUD}, or delete the old one on the tablet first`)
  }

  copy(): void {
    throw new Error(`the USB web page can't copy a document, so a marked copy can't be kept first: ${USE_CLOUD}`)
  }

  /** Sends what `create` held, in order. */
  async flush(): Promise<void> {
    while (this.pending.length) {
      const next = this.pending[0]
      await this.usb.uploadPdf(next.pdf, next.name)
      this.pending.shift()
    }
  }
}
