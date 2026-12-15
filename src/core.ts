/**
 * freehand-core: the rules every part of Freehand shares, as pure functions.
 *
 * The freehand Apps Script (script/main.ts, bundled into one file) and the Node renderer
 * (skills/send/render.ts) both use this file unchanged, so a proof or copy made by either is named,
 * labelled, laid out and recorded the same way. No I/O here: callers read Drive or the disk and
 * pass values in. That keeps it runnable in Apps Script, in Node, and in tests.
 *
 * The words a person sees on the pages (the Done page, the footer) live here too, so they can't
 * drift between the two renderers.
 */
import { supernoteFacts } from './devices/supernote/files.ts'

export type Mode = 'proof' | 'copy'

// ---------------------------------------------------------------------------------------------
// The page
//
// A page is described by where you want to write on it and how the words are set, in a few plain
// words: "study", "article large", "edit left". One word is a preset, a named bundle for one way
// of using paper; the others each change one thing. The same words work everywhere a page can be
// chosen: "page" in settings.json (your default), in paper.yml, in a Doc's tag, in a markdown
// file's frontmatter, on the command line and in a request from an agent.
//
// Where the writing goes:
//   margin   a wide margin beside the words, on the side of your writing hand
//   double   room between the lines (one of the line spacings)
//   room     room under each section
// How the words are set:
//   size     small, medium, large, huge: the whole page is scaled, so every renderer agrees
//   spacing  tight, normal, open, double
//   hand     right, left
//
// Choices are layered, widest first: your default, then the repo's, then the document's own, then
// what was asked for this one send. The most specific preset named is the starting point, and a
// word anyone set on top of a preset stays, whichever preset wins: "page": "huge left" in
// settings.json keeps every page huge and left-handed, whatever preset a send picks.
//
// To add a preset, add it to PRESETS. To add an option, add it to PageOptions and WORDS, give it
// a value in each preset, and teach pageLayout (and each renderer, if it isn't geometry) what it
// means. A person adds presets of their own with "presets" in settings.json or paper.yml.

export type Size = 'small' | 'medium' | 'large' | 'huge'
export type Spacing = 'tight' | 'normal' | 'open' | 'double'
export type Hand = 'right' | 'left'

export interface PageOptions {
  /** A wide margin for notes beside the words. */
  margin: boolean
  /** Room to write under each section. */
  room: boolean
  size: Size
  spacing: Spacing
  hand: Hand
}

export type Preset = 'study' | 'article' | 'edit' | 'worksheet' | 'reference'

/**
 * One way of using paper each: study a document with notes beside it, read an article straight
 * through, mark up a draft, fill in an agenda or a set of questions, keep a reference sheet.
 * `about` is the few words a person reads when choosing.
 */
export const PRESETS: Record<Preset, { about: string; use: string } & Omit<PageOptions, 'hand'>> = {
  study: { about: 'a wide margin for notes', use: 'Reading something closely and writing notes beside it. The page when nothing else is said.', margin: true, room: false, size: 'medium', spacing: 'normal' },
  article: { about: 'even margins, larger type', use: 'Reading straight through: an article, a long read, a chapter.', margin: false, room: false, size: 'large', spacing: 'normal' },
  edit: { about: 'a margin and double spacing', use: 'Marking up a draft: room between the lines for changes, and a margin for the longer ones.', margin: true, room: false, size: 'medium', spacing: 'double' },
  worksheet: { about: 'room under each section', use: 'Writing under each heading: an agenda, a set of questions, prompts.', margin: false, room: true, size: 'medium', spacing: 'normal' },
  reference: { about: 'small and tight', use: 'Fitting more on a page: a reference sheet, a long document to skim.', margin: false, room: false, size: 'small', spacing: 'tight' },
}

export const DEFAULT_PRESET: Preset = 'study'

/** Every word that sets one option. An on-or-off option is turned off with "no-": "no-margin". */
const WORDS: Record<string, Partial<PageOptions>> = {
  margin: { margin: true }, 'no-margin': { margin: false },
  room: { room: true }, 'no-room': { room: false },
  small: { size: 'small' }, medium: { size: 'medium' }, large: { size: 'large' }, huge: { size: 'huge' },
  tight: { spacing: 'tight' }, normal: { spacing: 'normal' }, open: { spacing: 'open' }, double: { spacing: 'double' },
  right: { hand: 'right' }, left: { hand: 'left' },
}

/** Each option, the words that set it, and what it does, in the order a person meets them. */
export const PAGE_OPTIONS: readonly { name: keyof PageOptions; words: readonly string[]; about: string }[] = [
  { name: 'margin', words: ['margin', 'no-margin'], about: 'A wide margin for notes beside the words, on the side of your writing hand.' },
  { name: 'room', words: ['room', 'no-room'], about: 'Room to write under each section: above every heading but the first, and at the end.' },
  { name: 'size', words: ['small', 'medium', 'large', 'huge'], about: 'How large everything reads. The whole page is scaled, pictures included.' },
  { name: 'spacing', words: ['tight', 'normal', 'open', 'double'], about: 'The space between lines. Double leaves room to write between them.' },
  { name: 'hand', words: ['right', 'left'], about: 'The side the notes margin is on.' },
]

const has = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k)

/** The words a person can use, for messages and docs: presets first. */
export const PAGE_WORDS: readonly string[] = [...Object.keys(PRESETS), ...Object.keys(WORDS)]

/** One layer of choice: maybe a preset, and whatever was set on top of it. */
export interface PageSpec { preset?: Preset; set: Partial<PageOptions> }

/** A person's own presets, by name: {"recipe": "article huge"}. */
export type OwnPresets = Readonly<Record<string, string>>

/**
 * Reads page words into one layer. A person's own preset stands for its words. Throws on a word
 * it doesn't know, naming the ones it does.
 */
export function readPage(words: string | null | undefined, own: OwnPresets = {}, seen: readonly string[] = []): PageSpec {
  const spec: PageSpec = { set: {} }
  for (const raw of (words || '').toLowerCase().split(/[\s,]+/).filter(Boolean)) {
    const word = raw.replace(/-hand(ed)?$/, '')
    if (has(PRESETS, word)) spec.preset = word as Preset
    else if (has(WORDS, word)) Object.assign(spec.set, WORDS[word])
    else if (has(own, word) && !seen.includes(word)) {
      const inner = readPage(own[word], own, [...seen, word])
      if (inner.preset) spec.preset = inner.preset
      Object.assign(spec.set, inner.set)
    } else if (word !== 'hand' && word !== 'handed') {
      throw new Error(`page: no "${raw}". Use ${[...Object.keys(PRESETS), ...Object.keys(own)].join(', ')}, and any of ${Object.keys(WORDS).join(', ')}.`)
    }
  }
  return spec
}

/** The page the layers add up to, widest first (your default, the repo's, the document's, this send's). */
export function resolvePage(layers: readonly (PageSpec | null | undefined)[]): PageOptions {
  let preset = DEFAULT_PRESET
  for (const l of layers) if (l?.preset) preset = l.preset
  const { about: _about, use: _use, ...base } = PRESETS[preset]
  const page: PageOptions = { ...base, hand: 'right' }
  for (const l of layers) if (l) Object.assign(page, l.set)
  return page
}

/**
 * The page as words: the nearest preset, then what differs. "study", "article huge left". Where
 * the writing goes says more about which preset a page is than how its words are set, so it
 * counts double: "worksheet large", not "article room".
 */
export function pageWords(page: PageOptions): string {
  const keys = ['margin', 'room', 'size', 'spacing'] as const
  const differs = (name: Preset): (typeof keys)[number][] => keys.filter((k) => PRESETS[name][k] !== page[k])
  const far = (name: Preset): number => differs(name).reduce((n, k) => n + (typeof page[k] === 'boolean' ? 2 : 1), 0)
  const names = Object.keys(PRESETS) as Preset[]
  const nearest = names.reduce((best, name) => (far(name) < far(best) ? name : best), names[0])
  const words: string[] = [nearest]
  for (const k of differs(nearest)) words.push(typeof page[k] === 'boolean' ? (page[k] ? k : `no-${k}`) : String(page[k]))
  if (page.hand === 'left') words.push('left')
  return words.join(' ')
}

/** A proof's marks are edits, and edits need somewhere to go. */
export function checkPage(mode: Mode, page: PageOptions): void {
  if (mode === 'proof' && !page.margin && !page.room && page.spacing !== 'double') {
    throw new Error('a proof needs somewhere to write your edits: a margin (study), double spacing (edit) or room under each section (worksheet)')
  }
}

/** A page's size and margins in inches, and how its words are set. */
export interface PageLayout {
  width: number
  height: number
  margin: { top: number; right: number; bottom: number; left: number }
  /** Body type for markdown, in points, and its line height. A Google Doc keeps its own type. */
  fontPt: number
  lineHeight: number
  /** Line spacing for a Google Doc's paragraphs, as Docs' multiplier (its default is 1.15). */
  docLineSpacing: number
  /** Room under each section, in inches; 0 for none. */
  room: number
}

/** How much larger than medium each size reads. */
const SCALE: Record<Size, number> = { small: 0.87, medium: 1, large: 1.13, huge: 1.35 }
const LINES: Record<Spacing, { css: number; doc: number }> = {
  tight: { css: 1.45, doc: 1.15 }, normal: { css: 1.7, doc: 1.5 }, open: { css: 2, doc: 1.8 }, double: { css: 2.6, doc: 2.5 },
}
const SCREEN = supernoteFacts.page // a page is laid out for a Supernote's screen unless pageLayout is given another
const EDGE = 0.5
const NOTES_MARGIN = 1.4
const ROOM = 1.75

/**
 * The layout for a page. Size is set by scaling the page itself, not the type: a device fits the
 * page to its screen, so a smaller page reads larger. That holds for both renderers and for
 * everything on the page (type, pictures, spacing), and the margins stay the same on the screen.
 */
export function pageLayout(page: PageOptions = resolvePage([]), screen: { width: number; height: number } = SCREEN): PageLayout {
  const z = SCALE[page.size]
  const inch = (n: number): number => Math.round((n / z) * 1000) / 1000
  const notes = page.margin ? NOTES_MARGIN : EDGE
  return {
    width: inch(screen.width),
    height: inch(screen.height),
    margin: { top: inch(0.5), bottom: inch(0.65), right: inch(page.hand === 'left' ? EDGE : notes), left: inch(page.hand === 'left' ? notes : EDGE) },
    fontPt: 11.5,
    lineHeight: LINES[page.spacing].css,
    docLineSpacing: LINES[page.spacing].doc,
    room: page.room ? inch(ROOM) : 0,
  }
}

export const POINTS_PER_INCH = 72

/** The width text and images may use, in points. Wider images are scaled down to it. */
export function textWidthPt(page: PageLayout = pageLayout()): number {
  return (page.width - page.margin.left - page.margin.right) * POINTS_PER_INCH
}

// ---------------------------------------------------------------------------------------------
// Names and rounds
//
// Every send has a record named "<title> (<mode> <n>, <date>)". A proof's PDF is "<title> - proof
// <n>.pdf": each round is a new file, so the e-ink device never loses marks to a replaced file, and the
// round comes last because an e-ink device's file list cuts long names in the middle, keeping the start
// and the end (two proofs of one Doc otherwise both read "freehand (pro ...6-11-29).pdf"). The date is
// on every page's footer and in the record. A copy's PDF keeps the bare title, so it can be
// rewritten in place and the e-ink device keeps its marks; its records still count up.

/**
 * A title as it goes into a file name. A title comes from a heading, a Doc or a web page, so it can
 * hold anything: "TCP/IP notes", or "../../elsewhere". Path separators and control characters become
 * a dash, leading dots go, and it stops at 120 characters, so a name is always one file in the folder
 * it was meant for. The record and the footer keep the title as written.
 */
export function fileTitle(title: string): string {
  const safe = title.replace(/[\\/\u0000-\u001f\u007f]+/g, '-').replace(/\s+/g, ' ').replace(/^[.\s]+/, '').slice(0, 120).trim()
  return safe || 'Untitled'
}

export function recordName(title: string, mode: Mode, round: number, date: string): string {
  return `${fileTitle(title)} (${mode} ${round}, ${date})`
}

export function pdfName(title: string, mode: Mode, round: number, _date?: string): string {
  return mode === 'proof' ? `${fileTitle(title)} - proof ${round}.pdf` : `${fileTitle(title)}.pdf`
}

const RECORD_NAME = /^(.*) \((proof|copy) (\d+), (\d{4}-\d{2}-\d{2})\)$/

export interface ParsedName {
  title: string
  mode: Mode
  round: number
  date: string
}

/** Reads a record's base name (no extension) back into its parts, or null if it isn't one. */
export function parseRecordName(base: string): ParsedName | null {
  const m = RECORD_NAME.exec(base)
  if (!m) return null
  return { title: m[1], mode: m[2] === 'copy' ? 'copy' : 'proof', round: Number(m[3]), date: m[4] }
}

/**
 * Of these record base names, the newest one with the same title and mode as `base`: the highest
 * round, and for one round the latest date. Null if there is none, or `base` isn't a record's name.
 */
export function newestRecordLike(base: string, existing: readonly string[]): string | null {
  const want = parseRecordName(base)
  if (!want) return null
  let newest: (ParsedName & { name: string }) | null = null
  for (const name of existing) {
    const r = parseRecordName(name)
    if (!r || r.mode !== want.mode || r.title !== want.title) continue
    if (!newest || r.round > newest.round || (r.round === newest.round && r.date > newest.date)) newest = { ...r, name }
  }
  return newest?.name ?? null
}

/** A Google Doc's ID, from its link or the ID itself; null if it is neither. */
export function docId(link: string): string | null {
  const m = /\/document\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{20,})/.exec(link) ?? /^([A-Za-z0-9_-]{20,})$/.exec(link.trim())
  return m ? m[1] : null
}

/** The next round for this title and mode, given the base names already in the sent folder. */
export function nextRound(title: string, mode: Mode, existing: readonly string[]): number {
  let max = 0
  for (const base of existing) {
    const p = parseRecordName(base)
    if (p && fileTitle(p.title) === fileTitle(title) && p.mode === mode) max = Math.max(max, p.round)
  }
  return max + 1
}

// ---------------------------------------------------------------------------------------------
// What the pages say

export interface LabelInput {
  source: string
  mode: Mode
  round: number
  date: string
  version: string
}

/** The footer on every page: source, mode and round, date, version. A mark always maps back. */
export function footerLabel(o: LabelInput): string {
  return `${o.source} · ${o.mode} ${o.round} · ${o.date} · ${o.version}`
}

/** A proof's last page. Marks are applied only once its box is ticked. */
export const DONE_PAGE = {
  heading: 'Done marking?',
  body:
    'When you have finished marking this proof, tick the box and sync. Until then nothing is ' +
    'applied, so you can mark it over as many sittings as you like.',
  box: 'Done: apply this proof',
  hint: (source: string): string => `Your edits go back into ${source}. A new round is a new proof.`,
} as const

// ---------------------------------------------------------------------------------------------
// Markdown and the snapshot

/** Markdown as Google's export writes it, cleaned for reading: no frontmatter, plain headings. */
export function cleanMarkdown(md: string): string {
  return md
    .replace(/^---\n[\s\S]*?\n---\n/, '')
    .replace(/^(#{1,6})[ \t]+\*\*(.+?)\*\*[ \t]*$/gm, '$1 $2')
}

/**
 * The snapshot: the words exactly as the pages show them, with each image as {{image:<tag>}}
 * (its tag, else its position from 1). Marks are read against this, never against the source as
 * it is now, because the source may have moved on. Image data (Google's export inlines every
 * image) is dropped.
 */
export function snapshot(md: string, tags: readonly (string | null)[]): string {
  let seen = 0
  return (
    cleanMarkdown(md)
      .replace(/^\[[^\]]+\]:\s*<?data:[^\n]*$/gm, '')
      .replace(/!\[[^\]]*\](\[[^\]]*\]|\([^)]*\))/g, () => {
        const tag = tags[seen] ?? String(seen + 1)
        seen++
        return `{{image:${tag}}}`
      })
      .replace(/\*\*(\{\{image:[^}]+\}\})\*\*/g, '$1') // the export bolds each image's paragraph
      .replace(/\n{3,}/g, '\n\n')
      .trim() + '\n'
  )
}

// ---------------------------------------------------------------------------------------------
// The record: one per send, never changed. Applying a proof adds "<name>.applied.json" beside it.

export type SourceRef =
  | { label: string; kind: 'google-doc'; id: string; revision: string }
  | { label: string; kind: 'git'; repo: string; path: string; commit: string; edits?: 'pull-request' | 'main' }
  | { label: string; kind: 'file'; path: string }
  | { label: string; kind: 'web'; url: string; retrieved: string }

export interface SentRecord {
  freehand: 1
  name: string
  pdf: string
  mode: Mode
  round: number
  date: string
  sent_at: string
  title: string
  source: SourceRef
  version: string
  pages: number | null
  done_page: number | null
  images: (string | null)[] | null
  snapshot: string
  sha256: string | null
  made_by: 'freehand-script' | 'freehand-render' | 'repo-renderer'
  pdf_id?: string
  /** The page it was laid out on, as words (pageWords). Missing on older records, and from a repo's own renderer. */
  page?: string
}

export interface RecordInput {
  title: string
  mode: Mode
  round: number
  date: string
  sentAt: string
  source: SourceRef
  version: string
  pages: number | null
  images: readonly (string | null)[]
  sha256: string | null
  madeBy: SentRecord['made_by']
  pdfId?: string
  page?: PageOptions
}

export function buildRecord(o: RecordInput): SentRecord {
  const name = recordName(o.title, o.mode, o.round, o.date)
  const record: SentRecord = {
    freehand: 1,
    name,
    pdf: pdfName(o.title, o.mode, o.round, o.date),
    mode: o.mode,
    round: o.round,
    date: o.date,
    sent_at: o.sentAt,
    title: o.title,
    source: o.source,
    version: o.version,
    pages: o.pages,
    done_page: o.mode === 'proof' ? o.pages : null,
    images: o.images.length ? [...o.images] : null,
    snapshot: `${name}.md`,
    sha256: o.sha256,
    made_by: o.madeBy,
  }
  if (o.pdfId) record.pdf_id = o.pdfId
  if (o.page) record.page = pageWords(o.page)
  return record
}

/** Counts a PDF's pages from its bytes. Good for Chromium's and Google's PDFs; null if unsure. */
export function countPdfPages(text: string): number | null {
  const n = (text.match(/\/Type\s*\/Page(?![s\w])/g) || []).length
  return n > 0 ? n : null
}

// ---------------------------------------------------------------------------------------------
// The tag: one "freehand:" line in a Google Doc's Drive description. It's the one interface for
// sending a Doc: a person types it in Drive, the menu writes it, or an agent sets it, and the
// freehand script acts on it and writes back what it did, so the line always shows the state.
//
//   freehand: proof                                send one round now
//   freehand: proof 2 sent 2026-11-30              round 2 went out; nothing to do
//   freehand: copy                                 keep a reading copy current
//   freehand: copy, folder: study/papers, updated 2026-11-30
//   freehand: copy, folder: articles, page: article   page words: a preset, and what to change
//   freehand: proof, error: <what went wrong>      skipped until the line is edited

export interface Tag {
  mode: Mode
  /** A proof waiting to be sent. Copies are standing, so this is false for them. */
  requested: boolean
  round?: number
  sent?: string
  folder?: string
  /** The page, as written ("article", "edit left"). Read with readPage. */
  page?: string
  updated?: string
  error?: string
}

const TAG_LINE = /^\s*freehand\s*:\s*(.*)$/i

export function parseTag(description: string | null | undefined): Tag | null {
  for (const line of (description || '').split('\n')) {
    const m = TAG_LINE.exec(line)
    if (!m) continue
    let rest = m[1].trim()
    let error: string | undefined
    const e = /(?:^|,)\s*error\s*:\s*/i.exec(rest)
    if (e) {
      error = rest.slice(e.index + e[0].length).trim()
      rest = rest.slice(0, e.index)
    }
    const parts = rest.split(',').map((s) => s.trim()).filter(Boolean)
    const head = /^(proof|copy)(?:\s+(\d+)\s+sent\s+(\d{4}-\d{2}-\d{2}))?$/i.exec(parts[0] || '')
    if (!head) return null
    const mode: Mode = head[1].toLowerCase() === 'copy' ? 'copy' : 'proof'
    const tag: Tag = { mode, requested: mode === 'proof' && !head[2] }
    if (head[2]) tag.round = Number(head[2])
    if (head[3]) tag.sent = head[3]
    for (const part of parts.slice(1)) {
      const folder = /^folder\s*:\s*(.+)$/i.exec(part)
      const page = /^page\s*:\s*(.+)$/i.exec(part)
      const updated = /^updated\s+(\S+)$/i.exec(part)
      if (folder) tag.folder = folder[1].trim().replace(/^\/+|\/+$/g, '')
      else if (page) tag.page = page[1].trim()
      else if (updated) tag.updated = updated[1]
    }
    if (error) tag.error = error
    return tag
  }
  return null
}

export function formatTag(tag: Tag): string {
  let head: string = tag.mode
  if (tag.mode === 'proof' && !tag.requested && tag.round && tag.sent) head += ` ${tag.round} sent ${tag.sent}`
  const parts = [head]
  if (tag.folder) parts.push(`folder: ${tag.folder}`)
  if (tag.page) parts.push(`page: ${tag.page}`)
  if (tag.updated) parts.push(`updated ${tag.updated}`)
  if (tag.error) parts.push(`error: ${tag.error}`)
  return `freehand: ${parts.join(', ')}`
}

/** The description with its freehand line replaced (or added last), every other line kept. */
export function withTag(description: string | null | undefined, tag: Tag): string {
  const lines = (description || '').split('\n')
  const i = lines.findIndex((l) => TAG_LINE.test(l))
  if (i >= 0) lines[i] = formatTag(tag)
  else lines.push(formatTag(tag))
  return lines.join('\n').replace(/^\n+/, '')
}

/** Splits a folder path from a tag ("study/papers") into its names. */
export function folderPath(folder: string | undefined): string[] {
  return (folder || '').split('/').map((s) => s.trim()).filter(Boolean)
}
