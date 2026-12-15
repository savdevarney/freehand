/**
 * Tracks a notebook's pages one by one: what's new, what changed, and what's left to read.
 *
 * The state is a folder a person keeps, for example in their notes repo: one small JSON file per
 * notebook with each page's id, creation date, a fingerprint of its ink and its status, and
 * nothing about what the page says, so it's safe to commit. Pictures and the device's handwriting
 * recognition only ever go to a scratch folder, for an AI to read and then delete.
 *
 * Nothing here knows a device: a Reader (src/devices/) turns its files into pages.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import type { Box, Device, ListedDocument } from '../devices/device.ts'
import { fileDocument } from '../devices/document.ts'
import { crop, encodePng, isBlank } from './raster.ts'

export const STATUSES = ['unparsed', 'changed', 'parsed', 'processed', 'blank', 'removed', 'archived', 'skipped'] as const
export type Status = (typeof STATUSES)[number]
/** Pages still to be read. */
const WAITING: readonly string[] = ['unparsed', 'changed']
/** Pages that were read: ink that differs now is a change, not a new page. */
const READ: readonly string[] = ['parsed', 'processed', 'changed']

export interface PageEntry { page: number; hash: string; created?: string; status: Status; seen_at?: string; read_at?: string }
/** `id` is the device's own id for the notebook, when it gives one: how a renamed notebook is known again. */
export interface NotebookState { freehand: 1; slug: string; source: string; id?: string; pages: Record<string, PageEntry>; scanned_at?: string }

/** A heading the writer marked: its level, where it is on the picture, and a picture of it alone. */
export interface WaitingHeading { level: number; box: Box; picture: string }
/**
 * A link the writer made. To a page: the notebook and page number when the page is one this state
 * knows, or the device's ids when it isn't. Or to a file on the device, or to a web address.
 */
export interface WaitingLink { box: Box | null; notebook?: string; page?: number; page_id?: string; notebook_id?: string; file?: string; url?: string }

/** A page waiting to be read: where its picture is, and what the device knows about it. */
export interface Waiting {
  notebook: string; page: number; page_id: string; created: string | null; status: Status
  keywords: string[]; handwriting: string
  headings: WaitingHeading[]; tagged: { keyword: string; box: Box }[]; links: WaitingLink[]
  picture: string
}
export interface Counts { new: number; changed: number; unchanged: number; blank: number; skipped: number }
/** One notebook's scan. `problem` says why a notebook could not be read; nothing about it was recorded. */
export interface Scanned { notebook: string; file: string; pages: number; counts: Counts; waiting: Waiting[]; problem?: string }

/** How many pixels of the page are kept around a heading in its own picture. */
const HEADING_ROOM = 24

/** Thrown for a mistake in what was asked: the command prints it and exits 1. */
export class Problem extends Error {}

/** The time now, to the second, in UTC. */
function now(): string {
  return new Date().toISOString().slice(0, 19) + '+00:00'
}

/** A notebook's name as a file name: lower case, letters and digits, at most 60 characters. */
export function slugify(name: string): string {
  return name.replace(/\.note$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '')
}

/**
 * JSON as the state files have always been written: two spaces, and every character outside
 * ASCII escaped, so a file written by an earlier Freehand doesn't change when nothing in it did.
 */
export function stateJson(value: unknown): string {
  return JSON.stringify(value, null, 2).replace(/[\u0080-￿]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')) + '\n'
}

/** The state folder: one <notebook>.json per notebook. */
export class Store {
  root: string
  constructor(root: string) { this.root = root }

  load(slug: string): NotebookState | undefined {
    const path = join(this.root, `${slug}.json`)
    return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) as NotebookState : undefined
  }

  save(slug: string, state: NotebookState): void {
    mkdirSync(this.root, { recursive: true })
    writeFileSync(join(this.root, `${slug}.json`), stateJson(state))
  }

  /** Every notebook's state. Files that start with _ are other records kept in the same folder. */
  all(): NotebookState[] {
    if (!existsSync(this.root)) return []
    return readdirSync(this.root).filter((f) => f.endsWith('.json') && !f.startsWith('_')).sort()
      .map((f) => JSON.parse(readFileSync(join(this.root, f), 'utf8')) as NotebookState)
  }

  /**
   * The state a notebook file belongs to. Two notebooks can shorten to the same slug: add -2, -3...
   * so each keeps its own state. A notebook that was renamed keeps the state it had: the device's
   * id for it is the same, and the file it was (`gone` says) is no longer there. A copy of a
   * notebook has the same id too, but the one it was copied from is still there, so it starts new.
   */
  slugFor(name: string, id?: string, gone: (source: string) => boolean = () => false): string {
    const base = slugify(name)
    for (let n = 1; ; n++) {
      const slug = n === 1 ? base : `${base}-${n}`
      const state = this.load(slug)
      if (state?.source === name) return slug
      if (state) continue
      // No state under its own name: one it was given under an earlier name, or the one it had before it was renamed.
      const all = this.all()
      const was = all.find((other) => other.source === name) ?? (id ? all.find((other) => other.id === id && gone(other.source)) : undefined)
      return was ? was.slug : slug
    }
  }

  /**
   * The notebook files that exist now, when the downloader keeps its record here (`_drive.json`,
   * written by skills/read/fetch-notebooks.ts); undefined when there is no record.
   */
  listed(): Set<string> | undefined {
    const record = join(this.root, '_drive.json')
    if (!existsSync(record)) return undefined
    try {
      return new Set(Object.values(JSON.parse(readFileSync(record, 'utf8')) as Record<string, { name?: string }>).flatMap((f) => f.name ?? []))
    } catch { return undefined }
  }
}

/** A page by id or number. A removed page keeps its number, so prefer the page still there. */
function find(state: NotebookState, page: string): PageEntry {
  if (Object.hasOwn(state.pages, page)) return state.pages[page]
  const hits = Object.values(state.pages).filter((e) => String(e.page) === page)
  const found = hits.find((e) => e.status !== 'removed') ?? hits[0]
  if (!found) throw new Problem(`no page ${page} in ${state.slug}`)
  return found
}

/**
 * What a notebook is called in the state: a file's name, or a listed document's name with its
 * folder, so two notebooks of one name in different folders are two.
 */
function sourceOf(item: string | ListedDocument): string {
  return typeof item === 'string' ? basename(item) : item.folder ? `${item.folder}/${item.name}` : item.name
}

/**
 * Records every page of each notebook, and draws each page still waiting to be read, new or
 * changed, as `<out>/<notebook>/p<page>.png` with `p<page>.json` beside it.
 */
export function scan(store: Store, device: Pick<Device, 'reader' | 'marksOf'>, paths: (string | ListedDocument)[], out: string, since?: string, log: (line: string) => void = console.error, template = true): Scanned[] {
  const report: Scanned[] = []
  const here = new Set(paths.map((p) => sourceOf(p)))
  const listed = store.listed()
  /** Where every page this state knows is, by the device's id for it: what a link to a page is looked up in. */
  let known: Map<string, { notebook: string; page: number }> | undefined
  const whereIs = (pageId: string): { notebook: string; page: number } | undefined => {
    if (!known) {
      known = new Map()
      for (const state of store.all()) for (const [id, entry] of Object.entries(state.pages)) if (entry.status !== 'removed') known.set(id, { notebook: state.slug, page: entry.page })
    }
    return known.get(pageId)
  }
  for (const path of paths) {
    const file = sourceOf(path)
    if (typeof path === 'string' && device.marksOf(file) !== null) {
      log(`skip ${file}: marks on a PDF are read with freehand marks`)
      continue
    }
    // One notebook that can't be read (a sync app's empty placeholder, a damaged file) is said and
    // left as it was; the others are still scanned.
    try {
      const notebook = device.reader.notebook(typeof path === 'string' ? fileDocument(path) : path.document(), (message) => log(`${file}: ${message}`))
      // The file a state was read from is gone when it isn't in this scan, and isn't in the downloader's
      // record of what exists, or, with no record, isn't beside this file.
      const gone = (source: string): boolean => !here.has(source) && (typeof path !== 'string' || (listed ? !listed.has(source) : !existsSync(join(dirname(path), source))))
      const slug = store.slugFor(file, notebook.id, gone)
      const had = store.load(slug)
      if (had && had.source !== file) log(`${slug}: ${had.source} is now ${file}: the same notebook, renamed`)
      const state: NotebookState = { freehand: 1, slug, source: file, ...(notebook.id ?? had?.id ? { id: notebook.id ?? had?.id } : {}), pages: had?.pages ?? {} }
      const counts: Counts = { new: 0, changed: 0, unchanged: 0, blank: 0, skipped: 0 }
      const seen = new Set<string>()
      const waiting: Waiting[] = []

      notebook.pages.forEach((page, i) => {
        const id = page.id ?? `index-${i}`
        seen.add(id)
        const tags = [...page.keywords, ...page.titles].filter(Boolean)
        let hash = page.fingerprint()
        // a keyword added after the page was read is a change too
        if (tags.length) hash = createHash('sha256').update(hash + '[' + tags.map((t) => JSON.stringify(t)).join(', ') + ']').digest('hex').slice(0, 16)
        const before = state.pages[id] as PageEntry | undefined
        let entry: PageEntry

        if (before && before.hash === hash) {
          before.page = i + 1
          counts.unchanged++
          if (!WAITING.includes(before.status)) return
          entry = before // still waiting from an earlier scan: draw it again below
        } else if (since && page.created && page.created < since && !before) {
          state.pages[id] = { page: i + 1, hash, created: page.created, status: 'skipped' }
          counts.skipped++
          return
        } else {
          const status: Status = before && READ.includes(before.status) ? 'changed' : 'unparsed'
          entry = { page: i + 1, hash, ...(page.created ? { created: page.created } : {}), status, seen_at: now() }
          counts[status === 'changed' ? 'changed' : 'new']++
          state.pages[id] = entry
        }

        const picture = page.picture()
        if (isBlank(picture)) {
          entry.status = 'blank'
          counts.blank++
          return
        }
        const drawn = template ? picture : page.ink()
        const folder = join(out, slug)
        mkdirSync(folder, { recursive: true })
        const name = `p${String(i + 1).padStart(4, '0')}`
        writeFileSync(join(folder, `${name}.png`), encodePng(drawn))
        const headings = page.headings.map((heading, n): WaitingHeading => {
          const own = join(folder, `${name}-h${n + 1}.png`)
          writeFileSync(own, encodePng(crop(drawn, heading.box, HEADING_ROOM)))
          return { level: heading.level, box: heading.box, picture: own }
        })
        const links = page.links.map((link): WaitingLink => {
          const at = link.box ?? null
          if (link.url) return { box: at, url: link.url }
          if (link.file) {
            const target = store.all().find((other) => other.source === basename(link.file as string))
            return { box: at, file: link.file, ...(target ? { notebook: target.slug } : {}) }
          }
          const pageId = link.page as string
          const inThis = notebook.pages.findIndex((p) => p.id === pageId)
          const found = inThis >= 0 && !link.notebook ? { notebook: slug, page: inThis + 1 } : whereIs(pageId)
          return found ? { box: at, ...found } : { box: at, page_id: pageId, ...(link.notebook ? { notebook_id: link.notebook } : {}) }
        })
        const details = {
          notebook: slug, page: i + 1, page_id: id, created: entry.created ?? null, status: entry.status,
          keywords: page.keywords, handwriting: page.recognition(),
          // A heading is stored as a picture of its ink: what it says is in its own picture here, for the reader.
          headings, tagged: page.tagged, links,
        }
        writeFileSync(join(folder, `${name}.json`), JSON.stringify(details, null, 2))
        waiting.push({ ...details, picture: join(folder, `${name}.png`) })
      })

      for (const [id, entry] of Object.entries(state.pages)) if (!seen.has(id)) entry.status = 'removed'
      state.scanned_at = now()
      store.save(slug, state)
      log(`${slug}: ${notebook.pages.length} pages | ` + Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(' | '))
      report.push({ notebook: slug, file, pages: notebook.pages.length, counts, waiting })
    } catch (e) {
      if (e instanceof Problem) throw e
      const problem = e instanceof Error ? e.message : String(e)
      log(`${file}: could not be read (${problem}). Nothing about it was recorded.`)
      report.push({ notebook: slugify(basename(file, extname(file))), file, pages: 0, counts: { new: 0, changed: 0, unchanged: 0, blank: 0, skipped: 0 }, waiting: [], problem })
    }
  }
  return report
}

/** One line per notebook: how many pages have each status, and the next pages to read. */
export function status(store: Store, slug?: string): string[] {
  const states = slug ? [store.load(slug)] : store.all()
  return states.map((state) => {
    if (!state) throw new Problem(`no state for ${slug}`)
    const tally: Record<string, number> = {}
    const todo: number[] = []
    for (const entry of Object.values(state.pages)) {
      tally[entry.status] = (tally[entry.status] ?? 0) + 1
      if (WAITING.includes(entry.status)) todo.push(entry.page)
    }
    const next = todo.length ? ` | next: [${todo.sort((a, b) => a - b).slice(0, 10).join(', ')}]` : ''
    return `${state.slug}: ` + Object.keys(tally).sort().map((k) => `${k} ${tally[k]}`).join(', ') + next
  })
}

/** Sets the status of pages, by number or id, and returns the notebook's status line. */
export function setStatus(store: Store, slug: string, pages: string[], status_: string): string[] {
  if (!(STATUSES as readonly string[]).includes(status_)) throw new Problem(`status must be one of ${[...STATUSES].sort().join(', ')}`)
  const state = store.load(slug)
  if (!state) throw new Problem(`no state for ${slug}`)
  for (const page of pages) {
    const entry = find(state, page)
    entry.status = status_ as Status
    if (status_ === 'parsed' || status_ === 'processed') entry.read_at = now()
  }
  store.save(slug, state)
  return status(store, slug)
}
