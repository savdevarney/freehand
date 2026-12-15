/**
 * Reads a reMarkable document: the files the tablet (and its desktop app, and an `.rmdoc`) keep
 * for one notebook or PDF, laid out the way xochitl lays them out:
 *
 *   <id>.metadata        the name you see, its folder, when it changed, folder or document
 *   <id>.content         the file type, and the pages: their ids, and for a PDF which of its pages each is
 *   <id>/<page id>.rm    one page's ink (a page with no ink has no file)
 *   <id>.pdf             the PDF itself, for a PDF document
 *
 * What it reads from is a `DocumentFiles`: a list of names and a way to read one, so a folder on
 * disk, the desktop app's copy and a zip all look the same to it.
 */
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { DeviceDocument, InkLayer, ListedDocument, MarkedPage, Notebook, NotebookPage, Warn } from '../device.ts'
import { folderDocument } from '../document.ts'
import type { Gray } from '../../ink/raster.ts'
import { drawScene, paperOf } from './draw.ts'
import { olderThanKnown, parseRm, rmVersion, type Scene } from './rm.ts'
import { unzip } from './zip.ts'

/** The files of one or more documents, by their path from the folder they are in (`<id>/<page>.rm`). */
export interface DocumentFiles {
  list(): string[]
  read(name: string): Uint8Array | undefined
}

/** A document's name, and where it is, from its `.metadata`. */
export interface DocumentInfo {
  id: string
  /** The name the writer sees. */
  name: string
  /** The id of the folder it is in: '' at the top, 'trash' in the trash. */
  parent: string
  /** A folder, which holds documents, rather than a document. */
  folder: boolean
  /** When it last changed (ISO 8601), if the device says. */
  modified: string | undefined
}

/** One page, as `.content` lists it. */
export interface PageRef {
  id: string
  /** The PDF's page this is on, from 1. Undefined for a page that isn't on a PDF, or one the writer added to it. */
  pdfPage: number | undefined
  /** A page the writer added between a PDF's pages. */
  added: boolean
  /** The words the writer tagged the page with. */
  tags: string[]
}

export interface DocumentRead extends DocumentInfo {
  /** `notebook`, `pdf`, `epub`, or what `.content` says. */
  kind: string
  pages: PageRef[]
}

/** The size of a PDF's page in points, from the PDF. Given by whoever opens the PDF. */
export type PdfPageSize = (page: number) => { width: number; height: number } | undefined

export interface MarksOptions {
  warn?: Warn
  /** How big a PDF's page is. Without it a page is taken to be Freehand's own, 6 x 8 in. */
  pdfPageSize?: PdfPageSize
}

/** PDF points for each unit of a page's paper grid, which sets how big the PDF is under the ink. */
const POINTS_PER_UNIT: [width: number, height: number, points: number][] = [[1404, 1872, 0.3177], [1620, 2160, 0.3144]]
const DEFAULT_POINTS_PER_UNIT = 0.3177
/** A page of Freehand's own proofs (6 x 8 in), when nothing says how big the PDF's page is. */
const FREEHAND_PAGE = { width: 432, height: 576 }

// What the files give ------------------------------------------------------------------------

type Json = Record<string, unknown>

function json(files: DocumentFiles, name: string): Json | undefined {
  const bytes = files.read(name)
  if (!bytes) return undefined
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes))
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Json
  } catch { /* said below */ }
  throw new Error(`${name} is not the JSON a reMarkable writes`)
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '')

/** The ids of the documents in the files, folders included, in name order. */
function ids(files: DocumentFiles): string[] {
  const found = new Set<string>()
  for (const name of files.list()) {
    const m = /^([^/]+)\.(metadata|content)$/.exec(name)
    if (m) found.add(m[1])
  }
  return [...found].sort()
}

function infoOf(files: DocumentFiles, id: string): DocumentInfo {
  const meta = json(files, `${id}.metadata`) ?? {}
  const when = Number(meta.lastModified)
  return {
    id,
    name: text(meta.visibleName) || id,
    parent: text(meta.parent),
    folder: meta.type === 'CollectionType',
    modified: Number.isFinite(when) && when > 0 ? new Date(when).toISOString() : undefined,
  }
}

/** Every document and folder, from their `.metadata`. A document that was deleted on the tablet is left out. */
export function listDocuments(files: DocumentFiles): DocumentInfo[] {
  return ids(files).filter((id) => {
    const meta = json(files, `${id}.metadata`)
    return meta !== undefined && meta.deleted !== true
  }).map((id) => infoOf(files, id))
}

/** The page list: cPages (software 3 and newer), or the older flat list and its map to the PDF's pages. */
function pagesOf(content: Json, kind: string, warn: Warn): PageRef[] {
  const tagsOf = (id: string): string[] => {
    const all = Array.isArray(content.pageTags) ? content.pageTags : []
    return all.flatMap((t) => (t && typeof t === 'object' && (t as Json).pageId === id && text((t as Json).name) ? [text((t as Json).name)] : []))
  }
  const isPdf = kind === 'pdf'
  const cPages = content.cPages as Json | undefined
  if (cPages && Array.isArray(cPages.pages)) {
    const refs: PageRef[] = []
    for (const entry of cPages.pages as unknown[]) {
      if (!entry || typeof entry !== 'object') continue
      const e = entry as Json
      const id = text(e.id)
      if (!id) continue
      if (e.deleted && typeof e.deleted === 'object' && Number((e.deleted as Json).value) > 0) continue // taken out on the tablet
      const redir = e.redir as Json | undefined
      const value = redir && typeof redir === 'object' ? Number(redir.value) : NaN
      const mapped = Number.isInteger(value) && value >= 0
      refs.push({ id, pdfPage: isPdf && mapped ? value + 1 : undefined, added: isPdf && !mapped, tags: tagsOf(id) })
    }
    return refs
  }
  const flat = Array.isArray(content.pages) ? (content.pages as unknown[]).filter((p): p is string => typeof p === 'string') : []
  const map = Array.isArray(content.redirectionPageMap) ? (content.redirectionPageMap as unknown[]) : undefined
  if (map && map.length !== flat.length && flat.length) warn(`the page list and the map to the PDF's pages are different lengths (${flat.length} and ${map.length}): pages past the shorter are read as they come`)
  return flat.map((id, i) => {
    const value = map ? map[i] : isPdf ? i : undefined // with no map, a PDF's pages are in its order
    const mapped = typeof value === 'number' && Number.isInteger(value) && value >= 0
    return { id, pdfPage: isPdf && mapped ? value + 1 : undefined, added: isPdf && !mapped, tags: tagsOf(id) }
  })
}

/** Reads a document's metadata and page list. With no id, the one document the files hold. */
export function readDocument(files: DocumentFiles, id?: string, warn: Warn = console.error): DocumentRead {
  const found = id ?? (() => {
    const documents = listDocuments(files).filter((d) => !d.folder)
    if (documents.length !== 1) throw new Error(`${documents.length ? 'several documents' : 'no document'} in these files: say which by its id`)
    return documents[0].id
  })()
  const content = json(files, `${found}.content`)
  if (!content && !json(files, `${found}.metadata`)) throw new Error(`no document ${found} in these files`)
  const info = infoOf(files, found)
  const kind = text(content?.fileType) || (files.read(`${found}.pdf`) ? 'pdf' : 'notebook')
  let pages = content ? pagesOf(content, kind, warn) : []
  if (!pages.length) { // no page list: the pages that have ink, in name order
    pages = files.list().flatMap((name) => {
      const m = new RegExp(`^${found.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/([^/]+)\\.rm$`).exec(name)
      return m ? [m[1]] : []
    }).sort().map((pageId, i) => ({ id: pageId, pdfPage: kind === 'pdf' ? i + 1 : undefined, added: false, tags: [] }))
  }
  return { ...info, kind, pages }
}

/** The PDF of a PDF document, if the files hold it. */
export function pdfOf(files: DocumentFiles, id?: string): Uint8Array | undefined {
  return files.read(`${id ?? readDocument(files).id}.pdf`)
}

// A page's ink ---------------------------------------------------------------------------------

/** What is drawn on a page, read when first needed. */
class Ink {
  readonly bytes: Uint8Array | undefined
  private readonly warn: Warn
  private cached: Scene | undefined
  constructor(bytes: Uint8Array | undefined, warn: Warn) { this.bytes = bytes; this.warn = warn }
  /** The page's scene. A page with no file is a blank one on the default paper. */
  scene(): Scene {
    if (!this.bytes) return { version: 6, paper: undefined, layers: [], text: '', skipped: [] }
    return (this.cached ??= parseRm(this.bytes, this.warn))
  }
}

/** Each message once: a page and its layers would otherwise say the same thing several times. */
function once(warn: Warn): Warn {
  const told = new Set<string>()
  return (message) => { if (!told.has(message)) { told.add(message); warn(message) } }
}

function inkOf(files: DocumentFiles, doc: string, page: PageRef, warn: Warn): Ink {
  return new Ink(files.read(`${doc}/${page.id}.rm`), warn)
}

const fingerprint = (bytes: Uint8Array | undefined): string => createHash('sha256').update(bytes ?? '').digest('hex').slice(0, 16)

/** The notebook: every page in `.content`'s order, whether or not it has ink. */
export function notebook(files: DocumentFiles, id?: string, warn: Warn = console.error): Notebook {
  const told = once(warn)
  const doc = readDocument(files, id, told)
  const old = new Set<number>()
  const pages = doc.pages.map((ref, index): NotebookPage => {
    const ink = inkOf(files, doc.id, ref, told)
    const version = ink.bytes ? rmVersion(ink.bytes) : 6
    if (ink.bytes && version !== undefined && version < 6) old.add(version)
    const unreadable = (): never => {
      throw new Error(version === undefined ? `page ${index + 1} is not a reMarkable page` : olderThanKnown(version))
    }
    const readable = (): Scene => (ink.bytes && (version === undefined || version < 6) ? unreadable() : ink.scene())
    const picture = (): Gray => drawScene(readable(), { extend: true })
    return {
      id: ref.id,
      created: undefined,
      keywords: ref.tags,
      titles: [],
      headings: [],
      tagged: [],
      links: [],
      fingerprint: () => fingerprint(ink.bytes),
      picture,
      ink: picture, // a page's template isn't drawn, so the picture is already the ink alone
      layers: (): InkLayer[] => {
        const scene = readable()
        return scene.layers.map((layer, i): InkLayer => ({
          name: layer.name || `Layer ${i + 1}`,
          showing: layer.visible,
          picture: () => drawScene(scene, { extend: true, layer: (_, n) => n === i }),
        })).reverse() // the scene is bottom first; a notebook lists the top first
      },
      recognition: () => (ink.bytes && version !== undefined && version >= 6 ? ink.scene().text.trim() : ''),
    }
  })
  if (old.size) told(`some pages are in a reMarkable format older than version 6 (${[...old].sort().join(', ')}), which this can't read: their pictures are left out. Opening the notebook on the tablet or the desktop app once updates them.`)
  return { id: doc.id, pages }
}

/** How many PDF points one unit of this page's grid is. */
function pointsPerUnit(scene: Scene): number {
  const paper = paperOf(scene)
  return POINTS_PER_UNIT.find(([w, h]) => w === Math.round(paper.width) && h === Math.round(paper.height))?.[2] ?? DEFAULT_POINTS_PER_UNIT
}

/**
 * The ink drawn on a PDF's pages: for each page that has ink, its PDF page number and a picture
 * of the ink alone, the size the PDF's page is in the ink's own units (so the ink and the page
 * line up when the page is fitted to the picture). A page the writer added between the PDF's
 * pages is on no PDF page, and is left out with a warning.
 */
export function marks(files: DocumentFiles, id?: string, options: MarksOptions = {}): MarkedPage[] {
  const told = once(options.warn ?? console.error)
  const doc = readDocument(files, id, told)
  if (doc.kind !== 'pdf') throw new Error(`${doc.name} is ${doc.kind === 'notebook' ? 'a notebook' : `a ${doc.kind}`}, not a PDF: its pages have no PDF page to mark`)
  const out: MarkedPage[] = []
  doc.pages.forEach((ref, index) => {
    const bytes = files.read(`${doc.id}/${ref.id}.rm`)
    if (!bytes) return // a page nothing was written on
    if (ref.added || ref.pdfPage === undefined) {
      told(`page ${index + 1} of ${doc.name} was added on the device between the PDF's pages, so it is on no PDF page: left out`)
      return
    }
    const version = rmVersion(bytes)
    if (version === undefined || version < 6) {
      told(`page ${index + 1} of ${doc.name} is in a reMarkable format this can't read${version === undefined ? '' : ` (version ${version})`}: left out`)
      return
    }
    const scene = parseRm(bytes, told)
    if (!scene.layers.some((l) => l.lines.length || l.highlights.length)) return // typed text alone, or nothing, marks nothing
    const number = ref.pdfPage
    out.push({
      page: number,
      picture: () => {
        const points = options.pdfPageSize?.(number) ?? FREEHAND_PAGE
        const per = pointsPerUnit(scene)
        return drawScene(scene, { size: { width: Math.round(points.width / per), height: Math.round(points.height / per) } })
      },
      recognition: () => scene.text.trim(),
    })
  })
  return out
}

// Where the files come from --------------------------------------------------------------------

/** The files in an `.rmdoc` (a zip of one document's files). */
export function zipFiles(rmdoc: Uint8Array): DocumentFiles {
  const entries = unzip(rmdoc)
  return { list: () => [...entries.keys()], read: (name) => entries.get(name) }
}

/** The files in memory, by path: for a test, or a caller that already has them. */
export function memoryFiles(entries: Record<string, Uint8Array | string>): DocumentFiles {
  const bytes = (v: Uint8Array | string): Uint8Array => (typeof v === 'string' ? new TextEncoder().encode(v) : v)
  return { list: () => Object.keys(entries), read: (name) => (name in entries ? bytes(entries[name]) : undefined) }
}

/**
 * A folder laid out as xochitl lays it out (the tablet's own, over SSH or a mount, or the desktop
 * app's copy). Read only. Looks one folder down for each document's pages, and no further.
 */
export function folderFiles(folder: string): DocumentFiles {
  return {
    list: () => readdirSync(folder, { withFileTypes: true }).flatMap((e) => (
      e.isDirectory() ? readdirSync(join(folder, e.name)).map((n) => `${e.name}/${n}`) : [e.name]
    )),
    read: (name) => {
      if (name.split('/').includes('..') || name.startsWith('/')) return undefined
      try { return readFileSync(join(folder, name)) } catch { return undefined }
    },
  }
}

/**
 * The files of a `DeviceDocument` as `DocumentFiles`. A document of one `.rmdoc` (the zip the
 * tablet's web page and the cloud hand out) is opened; any other is its files as they are.
 */
export function documentFiles(document: DeviceDocument): DocumentFiles {
  const names = document.files()
  if (names.length === 1 && /\.rmdoc$/i.test(names[0])) return zipFiles(document.read(names[0]))
  const have = new Set(names)
  return {
    list: () => names,
    read: (name) => (have.has(name) ? document.read(name) : undefined),
  }
}

// Listing a folder ------------------------------------------------------------------------------

/**
 * The documents in a folder laid out as xochitl lays it out (the desktop app's copy, or the
 * tablet's own): each notebook and PDF with the name the person sees, the folder it is in, and a
 * handle on its files. Folders themselves are not listed, only their names are used for `folder`;
 * the trash and anything deleted on the tablet are left out. Two documents of one name in one
 * folder get the start of their id after the name, so a name is always one document.
 */
export function listFolder(folder: string, warn: Warn = console.error): ListedDocument[] {
  const files = folderFiles(folder)
  const names = files.list()
  const all = new Map(listDocuments(files).map((d) => [d.id, d]))
  const pathOf = (id: string, depth = 0): string | undefined => {
    const doc = all.get(id)
    if (!doc || depth > 32) return undefined
    if (doc.parent === 'trash') return undefined
    const above = doc.parent === '' ? '' : pathOf(doc.parent, depth + 1)
    if (above === undefined) return undefined // in a folder that is in the trash, or is gone
    return above ? `${above}/${doc.name}` : doc.name
  }
  const listed: ListedDocument[] = []
  for (const doc of all.values()) {
    if (doc.folder || doc.parent === 'trash') continue
    const folderPath = doc.parent === '' ? '' : pathOf(doc.parent)
    if (folderPath === undefined) continue
    let kind: 'notebook' | 'pdf' | 'other' = 'other'
    let content: Json | undefined
    try { content = json(files, `${doc.id}.content`) } catch (e) { warn(`${doc.name}: ${(e as Error).message}`) }
    const fileType = text(content?.fileType) || (names.includes(`${doc.id}.pdf`) ? 'pdf' : 'notebook')
    if (fileType === 'notebook' || fileType === 'pdf') kind = fileType
    const mine = names.filter((n) => n === `${doc.id}.metadata` || n === `${doc.id}.content` || n === `${doc.id}.pdf` || n.startsWith(`${doc.id}/`))
    const ink = mine.some((n) => n.startsWith(`${doc.id}/`) && n.endsWith('.rm'))
    const modified = doc.modified ?? (() => { try { return statSync(join(folder, `${doc.id}.metadata`)).mtime.toISOString() } catch { return '' } })()
    listed.push({
      name: doc.name, folder: folderPath, kind, changed: modified, ink, id: doc.id,
      document: () => folderDocument(folder, mine, doc.name),
      pdf: () => files.read(`${doc.id}.pdf`),
    })
  }
  const same = new Map<string, number>()
  for (const d of listed) same.set(`${d.folder}/${d.name}`, (same.get(`${d.folder}/${d.name}`) ?? 0) + 1)
  return listed.map((d) => ((same.get(`${d.folder}/${d.name}`) ?? 0) > 1 ? { ...d, name: `${d.name} (${d.id.slice(0, 8)})` } : d))
    .sort((a, b) => `${a.folder}/${a.name}`.localeCompare(`${b.folder}/${b.name}`))
}
