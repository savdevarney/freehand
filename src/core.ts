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

export type Mode = 'proof' | 'copy'

/** The e-ink device page, in inches: 3:4 (a Supernote's screen), with a wide right margin for notes. */
export const PAGE = {
  width: 6,
  height: 8,
  margin: { top: 0.5, right: 1.4, bottom: 0.65, left: 0.5 },
  /** Line spacing for a Google Doc's paragraphs, as Docs' multiplier (its default is 1.15). */
  docLineSpacing: 1.5,
} as const

export const POINTS_PER_INCH = 72

/** The width text and images may use, in points. Wider images are scaled down to it. */
export function textWidthPt(): number {
  return (PAGE.width - PAGE.margin.left - PAGE.margin.right) * POINTS_PER_INCH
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

export function recordName(title: string, mode: Mode, round: number, date: string): string {
  return `${title} (${mode} ${round}, ${date})`
}

export function pdfName(title: string, mode: Mode, round: number, _date?: string): string {
  return mode === 'proof' ? `${title} - proof ${round}.pdf` : `${title}.pdf`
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

/** The next round for this title and mode, given the base names already in the sent folder. */
export function nextRound(title: string, mode: Mode, existing: readonly string[]): number {
  let max = 0
  for (const base of existing) {
    const p = parseRecordName(base)
    if (p && p.title === title && p.mode === mode) max = Math.max(max, p.round)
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
//   freehand: proof, error: <what went wrong>      skipped until the line is edited

export interface Tag {
  mode: Mode
  /** A proof waiting to be sent. Copies are standing, so this is false for them. */
  requested: boolean
  round?: number
  sent?: string
  folder?: string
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
      const updated = /^updated\s+(\S+)$/i.exec(part)
      if (folder) tag.folder = folder[1].trim().replace(/^\/+|\/+$/g, '')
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
