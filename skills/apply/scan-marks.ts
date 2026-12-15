/**
 * `freehand marks scan`: every marked PDF in the device's folders, with what Freehand sent it as,
 * and which of its pages changed. The usage notes are in read-marks.ts, which runs this.
 *
 * Nothing here holds what a mark says. A page's fingerprint is a hash of its ink; the state folder
 * keeps only fingerprints and times, so it is safe to commit, as the page tracker's is.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { Device, MarkedPage } from '../../src/devices/device.ts'
import { folderDocument, marksFiles, readMarks } from '../../src/devices/document.ts'
import { deviceNamed } from '../../src/devices/index.ts'
import type { Mode, SentRecord, SourceRef } from '../../src/core.ts'
import type { Marked } from '../../src/ink/marks.ts'
import { slugify, stateJson } from '../../src/ink/pages.ts'
import { isBlank, type Gray } from '../../src/ink/raster.ts'
import { wantsJson } from '../../src/output.ts'
import { wantedFile } from '../../src/watch.ts'
import { DEFAULT_CONFIG, readConfig } from '../../cli/config.ts'
import { expand, localFolders } from '../../cli/place.ts'
import { drawMarked } from './draw-marks.ts'

/** What is remembered of one PDF's marks: each marked page's fingerprint, and the latest it could have changed. */
export interface MarkState { freehand: 1; pdf: string; pages: Record<string, { hash: string; changed_at: string }>; scanned_at?: string }

export type PageState = 'new' | 'changed' | 'unchanged'

export interface ScannedPage {
  page: number
  /** A hash of the page's ink. It says whether the ink changed, and nothing about what it says. */
  fingerprint: string
  /** The marks file's time when this ink was first seen: the page changed no later than this. */
  changed_at: string
  /** Against the state folder, or the commit `against` names. Missing without a state folder. */
  state?: PageState
  picture?: string
  page_text?: string
  marked?: Marked[]
  handwriting?: string
}

export interface ScannedPdf {
  pdf: string
  /** When the marks file last changed. */
  marked_at: string
  pages: ScannedPage[]
  /** From the record of the send, when there is one. */
  title?: string
  mode?: Mode
  round?: number
  version?: string
  source?: SourceRef
  sent_at?: string
  record?: string
  done_page?: number
  done_page_marked?: boolean
  /** The day the round was applied, or false while it is open. Only for a proof with a record. */
  applied?: string | boolean
  /** A proof whose Done page has ink on it and that isn't applied yet. Look at the page to see the box is ticked. */
  ready?: boolean
  /** Why the marks couldn't be read, in place of pages. */
  problem?: string
}

export interface ScanOptions {
  /** Folders to look through, or PDFs. */
  folders: readonly string[]
  /** Where the records of what was sent are (freehand/sent), if anywhere. */
  sent?: string | null
  /** The top of the synced drive, so a PDF is remembered by its path on the drive. */
  drive?: string | null
  state?: string
  /** YYYY-MM-DD: only pages that changed on or after this day. */
  since?: string
  /** A commit of the repo the state folder is in: compare with the state as it was then. */
  against?: string
  out?: string
  exclude?: readonly string[]
  /** Only the PDFs Freehand sent: the ones with a record in `sent`. */
  sentOnly?: boolean
  /** The device the marks are from: a Supernote unless settings.json's `tablet` says otherwise. */
  device?: Device
}

/** Something the person asked for that can't be done, said in a line. */
export class ScanProblem extends Error {}

const iso = (ms: number): string => new Date(ms).toISOString().slice(0, 19) + '+00:00'

/** A hash of a page's ink. */
export function fingerprint(ink: Gray): string {
  return createHash('sha256').update(`${ink.width}x${ink.height}:`).update(ink.data).digest('hex').slice(0, 16)
}

/** The PDF a path is, or the PDF a marks file is of. */
function pdfOf(device: Device, path: string): string {
  const pdf = device.marksOf(basename(path))
  return pdf === null ? path : path.slice(0, path.length - basename(path).length) + pdf
}

/** Whether a name is a PDF's marks file. */
const isPdfMarks = (device: Device, name: string): boolean => /\.pdf$/i.test(device.marksOf(name) ?? '')

/** Every marks file under `at` (a folder, a PDF or a marks file) that has its PDF beside it. */
export function markFiles(at: string, exclude: readonly string[] = [], device: Device = deviceNamed()): string[] {
  if (!existsSync(at)) throw new ScanProblem(`nothing at ${at}`)
  if (!statSync(at).isDirectory()) {
    const pdf = pdfOf(device, at)
    const mark = marksFiles(device, pdf).find((file) => existsSync(file))
    return mark && existsSync(pdf) ? [mark] : []
  }
  const found: string[] = []
  for (const entry of readdirSync(at, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.')) continue
    const path = join(at, entry.name)
    if (entry.isDirectory()) found.push(...markFiles(path, exclude, device))
    else if (isPdfMarks(device, entry.name) && wantedFile(entry.name, exclude, device) && existsSync(pdfOf(device, path))) found.push(path)
  }
  return found
}

/** How a PDF is remembered: its path from the top of the drive, or from the folder above the one it was found through. */
function keyOf(pdf: string, root: string, drive: string | null | undefined): string {
  const under = (top: string): string | null => {
    const rel = relative(top, pdf)
    return rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel.split(sep).join('/') : null
  }
  return (drive && under(drive)) || (root === pdf ? null : under(dirname(root))) || basename(pdf)
}

/** The state folder: one small JSON file for each marked PDF. */
export class MarkStore {
  readonly root: string
  constructor(root: string) { this.root = root }

  private read(slug: string): MarkState | undefined {
    const path = join(this.root, `${slug}.json`)
    return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) as MarkState : undefined
  }

  /** The file name a PDF's state is kept under. Two PDFs can shorten to the same name: add -2, -3... */
  slugFor(key: string): string {
    const base = slugify(key.replace(/\.pdf$/i, '')) || 'marks'
    for (let n = 1; ; n++) {
      const slug = n === 1 ? base : `${base}-${n}`
      const state = this.read(slug)
      if (!state || state.pdf === key) return slug
    }
  }

  load(key: string): MarkState | undefined {
    const state = this.read(this.slugFor(key))
    return state?.pdf === key ? state : undefined
  }

  save(state: MarkState): void {
    mkdirSync(this.root, { recursive: true })
    writeFileSync(join(this.root, `${this.slugFor(state.pdf)}.json`), stateJson(state))
  }

  /** The state as it was at a commit of the repo this folder is in. */
  at(commit: string): (key: string) => MarkState | undefined {
    const git = (...args: string[]): string => execFileSync('git', ['-C', this.root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    if (!existsSync(this.root)) throw new ScanProblem(`no state folder at ${this.root}`)
    try { git('rev-parse', '--verify', '--quiet', `${commit}^{commit}`) } catch {
      throw new ScanProblem(`${this.root} has no commit "${commit}" (--against needs the state folder to be in a git repo)`)
    }
    const then: MarkState[] = git('ls-tree', '--name-only', commit, './').split('\n').filter((f) => f.endsWith('.json'))
      .map((f) => { try { return JSON.parse(git('show', `${commit}:./${basename(f)}`)) as MarkState } catch { return null } })
      .filter((s): s is MarkState => !!s && typeof s.pdf === 'string')
    return (key) => then.find((s) => s.pdf === key)
  }
}

/** The records in the sent folder, by the PDF each one made: the latest send of a name wins. */
function recordsIn(sent: string | null | undefined): { byPath: Map<string, SentRecord>; byName: Map<string, SentRecord> } {
  const byPath = new Map<string, SentRecord>()
  const byName = new Map<string, SentRecord>()
  if (!sent || !existsSync(sent)) return { byPath, byName }
  const records = readdirSync(sent).filter((f) => f.endsWith('.json') && !f.endsWith('.applied.json'))
    .flatMap((f) => { try { return [JSON.parse(readFileSync(join(sent, f), 'utf8')) as SentRecord & { pdf_path?: string }] } catch { return [] } })
    .filter((r) => r.freehand === 1 && typeof r.pdf === 'string')
    .sort((a, b) => String(a.sent_at).localeCompare(String(b.sent_at)))
  for (const r of records) {
    byName.set(r.pdf, r)
    if (r.pdf_path) byPath.set(resolve(r.pdf_path), r)
  }
  return { byPath, byName }
}

/** Whether a round is closed: the day in its `.applied.json`, true if it has none, or false. */
function appliedOn(sent: string, name: string): string | boolean {
  const file = join(sent, `${name}.applied.json`)
  if (!existsSync(file)) return false
  try { return (JSON.parse(readFileSync(file, 'utf8')) as { applied?: string }).applied ?? true } catch { return true }
}

/** A marked PDF found in a folder: where it is remembered, when its marks last changed, and how its marks are read. */
interface Found {
  /** The PDF's path. For a device that lists its documents it is the document's place in the folder, and no file. */
  pdf: string
  key: string
  markedAt: string
  /** The PDF's own bytes, for a PDF that has no file of its own to open. */
  pdfBytes?: Uint8Array
  read(): Promise<MarkedPage[]>
}

/** The marked PDFs under one folder or file the person named. */
function* foundIn(root: string, o: ScanOptions, device: Device): Generator<Found> {
  if (device.reader.list) {
    // A device that lists its documents: a reMarkable's desktop folder. Read, never written.
    if (!existsSync(root)) throw new ScanProblem(`nothing at ${root}`)
    if (!statSync(root).isDirectory()) throw new ScanProblem(`${root} is a file: a ${device.name}'s marks are found in a folder (its desktop app's)`)
    for (const doc of device.reader.list(root)) {
      if (doc.kind !== 'pdf' || !doc.ink || (o.exclude ?? []).includes(doc.name.toLowerCase())) continue
      const name = `${doc.name}.pdf`
      const bytes = doc.pdf()
      yield {
        pdf: join(root, ...(doc.folder ? doc.folder.split('/') : []), name),
        key: doc.folder ? `${doc.folder}/${name}` : name,
        markedAt: iso(Date.parse(doc.changed) || 0),
        ...(bytes ? { pdfBytes: bytes } : {}),
        read: () => readMarks(device.reader, doc.document(), bytes),
      }
    }
    return
  }
  for (const mark of markFiles(root, o.exclude, device)) {
    const pdf = pdfOf(device, mark)
    const files = marksFiles(device, pdf).filter((file) => existsSync(file))
    yield {
      pdf,
      key: keyOf(pdf, device.marksOf(basename(root)) !== null ? pdf : root, o.drive),
      markedAt: iso(Math.max(...files.map((file) => statSync(file).mtimeMs))),
      read: () => Promise.resolve(device.reader.marks(folderDocument(dirname(files[0]), files.map((file) => basename(file))))),
    }
  }
}

/**
 * Looks at every marked PDF. Lists each with its marked pages; with `since`, only the pages that
 * changed on or after that day. With `out`, draws the pages listed (with a state folder and no
 * `since`, only the new and changed ones), and remembers the drawn pages in the state folder.
 */
export async function scanMarks(o: ScanOptions): Promise<ScannedPdf[]> {
  const device = o.device ?? deviceNamed()
  if (o.since !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(o.since)) throw new ScanProblem(`--since takes a day as YYYY-MM-DD, not "${o.since}"`)
  if (o.against && !o.state) throw new ScanProblem('--against compares with a state folder as it was: give --state too')
  const since = o.since ? new Date(`${o.since}T00:00:00`).getTime() : null
  const store = o.state ? new MarkStore(o.state) : null
  const then = store && o.against ? store.at(o.against) : null
  const { byPath, byName } = recordsIn(o.sent)
  const seen = new Set<string>()
  const dirs = new Set<string>()
  const result: ScannedPdf[] = []

  for (const root of o.folders.map((f) => resolve(f))) {
    for (const found of foundIn(root, o, device)) {
      const { pdf, key, markedAt } = found
      if (seen.has(pdf)) continue
      seen.add(pdf)
      const entry: ScannedPdf = { pdf, marked_at: markedAt, pages: [] }
      const record = byPath.get(pdf) ?? byName.get(basename(pdf))
      if (o.sentOnly && !record) continue
      if (record) {
        Object.assign(entry, { title: record.title, mode: record.mode, round: record.round, version: record.version, source: record.source, sent_at: record.sent_at, record: record.name })
      }

      let marked: { page: MarkedPage; ink: Gray }[]
      try {
        marked = (await found.read()).map((page) => ({ page, ink: page.picture() })).filter((m) => !isBlank(m.ink)).sort((a, b) => a.page.page - b.page.page)
      } catch (e) {
        result.push({ ...entry, problem: (e as Error).message })
        continue
      }

      const now = store?.load(key)
      const before = then ? then(key) : now
      const pages = marked.map(({ page, ink }): ScannedPage & { hash: string } => {
        const hash = fingerprint(ink)
        const was = before?.pages[String(page.page)]
        const same = was?.hash === hash
        const known = same ? was : now?.pages[String(page.page)]?.hash === hash ? now.pages[String(page.page)] : undefined
        return { page: page.page, fingerprint: hash, hash, changed_at: known?.changed_at ?? markedAt, ...(store ? { state: same ? 'unchanged' : was ? 'changed' : 'new' } : {}) }
      })

      if (record?.mode === 'proof' && record.done_page) {
        entry.done_page = record.done_page
        entry.done_page_marked = pages.some((p) => p.page === record.done_page)
        entry.applied = o.sent ? appliedOn(o.sent, record.name) : false
        entry.ready = entry.done_page_marked && !entry.applied
      }

      const listed = since === null ? pages : pages.filter((p) => Date.parse(p.changed_at) >= since)
      if (since !== null && !listed.length) continue
      const drawn = !o.out ? [] : since !== null || !store ? listed : listed.filter((p) => p.state !== 'unchanged')
      if (o.out && drawn.length) {
        let dir = slugify(key.replace(/\.pdf$/i, '')) || 'marks'
        for (let n = 2; dirs.has(dir); n++) dir = `${dir.replace(/-\d+$/, '')}-${n}`
        dirs.add(dir)
        const numbers = new Set(drawn.map((p) => p.page))
        for (const read of await drawMarked(found.pdfBytes ?? pdf, marked.filter((m) => numbers.has(m.page.page)), join(o.out, dir))) {
          Object.assign(listed.find((p) => p.page === read.page)!, { picture: read.picture, page_text: read.page_text, marked: read.marked, handwriting: read.handwriting })
        }
        // A page counts as seen once it has been drawn for someone to read. Comparing with a commit changes nothing.
        if (store && !then) {
          const kept: MarkState['pages'] = {}
          for (const p of pages) {
            const was = now?.pages[String(p.page)]
            if (numbers.has(p.page)) kept[String(p.page)] = { hash: p.hash, changed_at: p.changed_at }
            else if (was) kept[String(p.page)] = was
          }
          store.save({ freehand: 1, pdf: key, pages: kept, scanned_at: iso(Date.now()) })
        }
      }
      const { pages: _none, ...about } = entry
      result.push({ ...about, pages: listed.map(({ hash: _hash, ...page }) => page) })
    }
  }
  return result
}

/** One line for each PDF, for a person. */
export function summary(scanned: readonly ScannedPdf[]): string[] {
  if (!scanned.length) return ['no marks found']
  return scanned.map((s) => {
    if (s.problem) return `${basename(s.pdf)}: ${s.problem}`
    const count = (state: PageState): number => s.pages.filter((p) => p.state === state).length
    const parts = [`${s.pages.length} ${s.pages.length === 1 ? 'page' : 'pages'} marked`, `last marked ${s.marked_at.slice(0, 10)}`]
    if (s.pages.some((p) => p.state)) parts.push(`new ${count('new')}`, `changed ${count('changed')}`, `unchanged ${count('unchanged')}`)
    if (s.mode) parts.push(s.mode === 'proof' ? `proof ${s.round}` : 'copy')
    if (s.applied) parts.push(`applied${typeof s.applied === 'string' ? ` ${s.applied}` : ''}`)
    else if (s.ready) parts.push('Done page marked: ready to apply')
    else if (s.done_page) parts.push('not done')
    return `${basename(s.pdf)}: ${parts.join(' | ')}`
  })
}

/**
 * Closes a proof's round: writes `<record name>.applied.json` beside its record, which is never
 * changed. For when the edits were made by hand; the freehand-apply skill writes the same file.
 */
export function closeRound(pdf: string, sent: string, o: { edits?: number; waiting?: readonly string[]; pullRequest?: string; today?: string } = {}): { record: string; file: string; applied: string } {
  const { byPath, byName } = recordsIn(sent)
  const record = byPath.get(resolve(pdf)) ?? byName.get(basename(pdf))
  if (!record) throw new ScanProblem(`no record of ${basename(pdf)} in ${sent}: only a proof Freehand sent has a round to close`)
  if (record.mode !== 'proof') throw new ScanProblem(`${basename(pdf)} is a reading copy: it has no round to close`)
  const file = join(sent, `${record.name}.applied.json`)
  if (existsSync(file)) throw new ScanProblem(`${record.name} is already closed (${file})`)
  const d = new Date()
  const applied = o.today ?? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  writeFileSync(file, JSON.stringify({ applied, edits: o.edits ?? null, waiting: [...(o.waiting ?? [])], pull_request: o.pullRequest ?? null, merge_commit: null }, null, 2) + '\n', { flag: 'wx' })
  return { record: record.name, file, applied }
}

/** The config, and the device's folders on disk when the drive has a settings.json. */
function setup(configFlag: string | undefined): { file: string; config: ReturnType<typeof readConfig> | null; folders: ReturnType<typeof localFolders> | null } {
  const file = configFlag ? expand(configFlag) : DEFAULT_CONFIG
  const config = configFlag || existsSync(file) ? readConfig(file) : null
  const folders = config?.drive && existsSync(config.settings ?? join(config.drive, 'freehand', 'settings.json')) ? localFolders(config.drive, config.settings ?? undefined) : null
  return { file, config, folders }
}

/** `freehand marks close <file.pdf> [flags]`. Returns the exit code. */
export function closeMain(argv: readonly string[], log: (line: string) => void = console.log, say: (line: string) => void = console.error): number {
  const one: Record<string, string> = {}
  const waiting: string[] = []
  const rest: string[] = []
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) { rest.push(argv[i]); continue }
    const [name, inline] = argv[i].split(/=(.*)/s)
    if (!['--edits', '--waiting', '--pull-request', '--sent', '--config'].includes(name)) { say(`freehand marks close: unrecognized argument: ${argv[i]}`); return 2 }
    const value = inline ?? argv[++i]
    if (value === undefined) { say(`freehand marks close: argument ${name}: expected one argument`); return 2 }
    if (name === '--waiting') waiting.push(value)
    else one[name] = value
  }
  try {
    if (rest.length !== 1) throw new ScanProblem('usage: freehand marks close <file.pdf> [--edits <n>] [--waiting "<line>"]... [--pull-request <url>] [--sent <dir>] [--config <file>]')
    if (one['--edits'] !== undefined && !/^\d+$/.test(one['--edits'])) throw new ScanProblem(`--edits takes a number, not "${one['--edits']}"`)
    const sent = one['--sent'] ? expand(one['--sent']) : setup(one['--config']).folders?.sent
    if (!sent) throw new ScanProblem('no sent folder to find the record in: give --sent <dir>')
    const closed = closeRound(expand(rest[0]), sent, { edits: one['--edits'] === undefined ? undefined : Number(one['--edits']), waiting, pullRequest: one['--pull-request'] })
    say(`closed ${closed.record}`)
    log(JSON.stringify(closed))
    return 0
  } catch (e) {
    say((e as Error).message)
    return e instanceof ScanProblem ? 2 : 1
  }
}

const FLAGS = ['--config', '--sent', '--state', '--since', '--against', '--out']


/** `freehand marks scan [<folder | file.pdf>...] [flags]`. Returns the exit code. */
export async function main(argv: readonly string[], log: (line: string) => void = console.log, say: (line: string) => void = console.error): Promise<number> {
  const found: Record<string, string> = {}
  const rest: string[] = []
  const json = wantsJson(argv)
  for (let i = 0; i < argv.length; i++) {
    const [name, inline] = argv[i].startsWith('--') ? argv[i].split(/=(.*)/s) : [argv[i]]
    if (argv[i] === '--json') continue
    if (!argv[i].startsWith('--')) { rest.push(argv[i]); continue }
    if (!FLAGS.includes(name)) { say(`freehand marks scan: unrecognized argument: ${argv[i]}`); return 2 }
    const value = inline ?? argv[++i]
    if (value === undefined) { say(`freehand marks scan: argument ${name}: expected one argument`); return 2 }
    found[name] = value
  }
  try {
    const { file, config, folders } = setup(found['--config'])
    let look = rest.map(expand)
    const named = look.length > 0 || !!config?.marks.length
    if (!look.length) {
      if (!config) throw new ScanProblem(`name a folder or a PDF to look at, or run \`freehand init\` to write ${DEFAULT_CONFIG}`)
      // A device that is sent to directly has its folders on the tablet, not on this computer: its marks are read from where `marks:` says.
      look = config.marks.length ? config.marks : folders && deviceNamed(folders.tablet).sends !== 'direct' ? [folders.documents, folders.proofs, folders.copies] : []
      // A folder inside another one listed is already covered.
      look = [...new Set(look)].filter((f) => !look.some((other) => other !== f && f.startsWith(other + sep)))
      if (!look.length) throw new ScanProblem(`${file} names no marks: folders, and there's no settings.json to find the device's folders from. Name a folder to look at.`)
    }
    const scanned = await scanMarks({
      folders: look,
      sent: found['--sent'] ? expand(found['--sent']) : folders?.sent ?? null,
      drive: config?.drive,
      state: found['--state'] ? expand(found['--state']) : undefined,
      since: found['--since'],
      against: found['--against'],
      out: found['--out'] ? expand(found['--out']) : undefined,
      exclude: config?.exclude,
      sentOnly: !named,
      device: deviceNamed(folders?.tablet),
    })
    for (const line of summary(scanned)) say(line)
    if (json) log(JSON.stringify(scanned, null, 2))
    else if (found['--out'] && scanned.some((s) => s.pages.some((p) => p.picture))) say(`The marked pages are drawn in ${expand(found['--out'])}. They're handwriting: delete the folder once they're read.`)
    return 0
  } catch (e) {
    say((e as Error).message)
    return e instanceof ScanProblem ? 2 : 1
  }
}
