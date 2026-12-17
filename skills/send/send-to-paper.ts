#!/usr/bin/env node
/**
 * send-to-paper: markdown in git to the e-ink device, with no computer on. The "Send to paper" workflow
 * (.github/workflows/send-to-paper.yml) runs this from the root of the repo it was called for. It reads
 * that repo's paper.yml, finds the reading copies whose words, pictures or renderer changed since they
 * were last sent and the proofs waiting in the queue, renders each with render.ts, and writes batch
 * folders: the PDFs, their records and snapshots, and paper-batch.json saying where each goes in Drive.
 * The workflow uploads each folder as an artifact named paper-<commit>-<n>; the freehand script, which
 * runs as the person, downloads it within a minute, places everything (script/paper.ts) and deletes the
 * artifact. Pull, not push: the workflow needs no Google account and no secrets.
 *
 * What was sent is written down in the repo: freehand/paper.json (each copy's fingerprint, each
 * title's last round) and paper.yml without the proofs that went out. The workflow commits both; on
 * a computer they are left for the person to commit.
 *
 *   node skills/send/send-to-paper.ts --plan                     what is due, and nothing sent; writes copies=, proofs=, live= to GITHUB_OUTPUT
 *   node skills/send/send-to-paper.ts --out <dir> --prefix <p>   render into <dir>/1, <dir>/2, ... and record it
 *   node skills/send/send-to-paper.ts --place <drive> [--settings <file>]
 *        on a computer, no CI: render and save straight into the device's folders on disk, where
 *        <drive> is the top of the synced drive (folders come from <drive>/freehand/settings.json)
 *        For a reMarkable, which is sent to directly, <drive> is the folder Freehand keeps its records in,
 *        and the PDFs go to the tablet through reMarkable's cloud or a USB cable (settings.json's
 *        "remarkable": { "send": "cloud" | "usb" }; see `freehand remarkable status`)
 *
 *   --unless-workflow    with --place: send nothing if this repo has the Send to paper workflow,
 *                        which sends it already. The watcher passes this; a person who types
 *                        `freehand send` asked for it, and is not turned away.
 *   --no-own-renderers   with --place: refuse a repo whose paper.yml names a renderer of its own
 *
 * Who sends a repo is decided where each sender is set up, not in paper.yml. The workflow sends a
 * repo that has it (.github/workflows/, calling send-to-paper.yml). The watcher sends the repos its
 * config lists, and leaves one that has the workflow to the workflow. `freehand send`, typed in the
 * repo, always sends. Whoever sends second finds it done: what was sent is in the repo, and the
 * placer leaves alone a copy or a proof that is the same as the last one (src/place.ts).
 *
 * An older paper.yml may have a `placed_by` line. It is still read for now, as it always was: any
 * value but `workflow` (`local`, or a word of the repo's own such as `mac`) tells the workflow to
 * leave the repo to a computer, and `placed_by: workflow` does nothing.
 *
 * Settings come from the environment: PAPER_MANIFEST (default freehand/paper.json), PAPER_TIME_ZONE
 * (the person's, for the date on the pages; default UTC, or settings.json's timeZone with --place)
 * and GITHUB_REPOSITORY (owner/name; on a computer, the origin remote's).
 */
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { parse, parseDocument } from 'yaml'
import { readArgs, UsageError } from '../../src/args.ts'
import { notesOf, runCommand } from '../../src/command.ts'
import { buildRecord, parseRecordName, pdfName, readPage, snapshot, type Mode, type OwnPresets, type SentRecord } from '../../src/core.ts'
import { deviceNamed } from '../../src/devices/index.ts'
import { runnable, source } from '../../src/where.ts'
import { expand, localFolders, openTablet, tabletIn, placeBatches, placeBatchesOnTablet, settingsFile, type TabletOptions } from '../../cli/place.ts'
import { slugOf } from '../setup/add-repo.ts'

// The renderer runs as this file does (from source, or from the build); what's fingerprinted is
// always its source, so a copy isn't sent again just because it was rendered from the build.
const RENDERER = runnable('skills/send/render.ts')
const SOURCES = [source('skills/send/render.ts'), source('src/core.ts')]

// One artifact must download into Apps Script in one fetch (50 MB at most), so a batch stays under
// this, and a run makes at most MAX_BATCHES (the workflow has that many upload steps). The rest waits.
export const BATCH_BYTES = 30e6
export const MAX_BATCHES = 4

// ---------------------------------------------------------------------------------------------
// paper.yml

/** A Drive folder: its full path from My Drive, and its ID when paper.yml knows it. */
export interface FolderRef { path: string; id: string }
/** A copy rule: the files it matches, and the folder under the e-ink device's documents folder they go to. */
export interface CopyRule { glob: string; folder: string | null; page: string | null }
/** A queued proof: one markdown file, and the title to send it under (else one is made). */
export interface ProofLine { index: number; file: string; title: string | null; page: string | null }

/**
 * A repo's own renderer for one mode, for a repo whose pages look its own way. `run` is called from
 * the repo's root as `<run> <file> --mode <mode> --title <title> --round <n> --date <date> --out <dir>`
 * and prints, as its last line, {"pdf": "<path>", "pages": <n>}, plus for a copy, optionally,
 * "to": "<folder>/<name>.pdf" under the documents folder (the repo names its own copies), and for a
 * proof, optionally, "done_page". Freehand still writes the record and the snapshot. `setup` runs
 * once before any rendering; `files` are the renderer's own files, so a change to them sends again.
 */
export interface RepoRenderer { run: string; setup: string | null; files: string[] }

export interface Paper {
  renderers: Partial<Record<Mode, RepoRenderer>>
  copies: CopyRule[]
  proofs: ProofLine[]
  folder: string | null
  /** The repo's page, in words ("study", "article large"), and presets of its own, by name. */
  page: string | null
  presets: OwnPresets
  edits: 'pull-request' | 'main'
  /**
   * Read for older files only, as written. Any value but `workflow` tells the workflow to stand
   * down: the key was never checked, so a repo may have a word of its own there. Null when not written.
   */
  placedBy: string | null
  drive: { root: FolderRef; proofs: FolderRef | null; copies: FolderRef | null; folders: FolderRef[] }
}

const trimPath = (p: unknown): string => String(p ?? '').split('/').map((s) => s.trim()).filter(Boolean).join('/')

const KEYS = ['copies', 'proofs', 'folder', 'page', 'presets', 'edits', 'placed_by', 'renderers', 'drive', 'follow'] as const
const isMap = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * Reads and checks a paper.yml. People write this file by hand, so nothing in it is taken on
 * trust: a key or a value that isn't one Freehand knows stops the send with every problem listed,
 * instead of sending something other than what was meant (or nothing, quietly).
 */
export function readPaper(text: string): Paper {
  let raw: unknown
  try { raw = parse(text) ?? {} } catch (e) { throw new Error(`paper.yml isn't valid YAML: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`) }
  if (!isMap(raw)) throw new Error('paper.yml should be a set of keys (copies:, proofs:, ...)')
  const problems: string[] = []
  const str = (v: unknown, name: string): string | null => {
    if (v === undefined || v === null) return null
    if (typeof v !== 'string') { problems.push(`${name} should be text`); return null }
    return v
  }
  const list = (v: unknown, name: string): unknown[] => {
    if (v === undefined || v === null) return []
    if (!Array.isArray(v)) { problems.push(`${name} should be a list`); return [] }
    return v
  }
  const map = (v: unknown, name: string): Record<string, unknown> => {
    if (v === undefined || v === null) return {}
    if (!isMap(v)) { problems.push(`${name} should be a set of keys`); return {} }
    return v
  }
  const oneOf = <T extends string>(v: unknown, name: string, words: readonly T[], fallback: T): T => {
    if (v === undefined || v === null) return fallback
    if (!words.includes(v as T)) { problems.push(`${name} should be ${words.join(' or ')}, not ${JSON.stringify(v)}`); return fallback }
    return v as T
  }
  for (const key of Object.keys(raw)) if (!KEYS.includes(key as typeof KEYS[number])) problems.push(`there is no ${key}: key (the keys are ${KEYS.filter((k) => k !== 'placed_by').join(', ')})`)

  const d = map(raw.drive, 'drive')
  const ref = (v: unknown, name: string): FolderRef | null => {
    if (v === undefined || v === null) return null
    if (!isMap(v)) { problems.push(`${name} should be {path, id}`); return null }
    return { path: trimPath(str(v.path, `${name}.path`)), id: str(v.id, `${name}.id`) ?? '' }
  }
  const root = ref(d.root, 'drive.root') ?? { path: 'Supernote/Document', id: '' }
  // A folder may be written from My Drive ("Supernote/Document/study") or under the documents folder ("study").
  const underRoot = (f: string | null): string | null => {
    const p = trimPath(f)
    if (!p) return null
    return p.startsWith(root.path + '/') ? p.slice(root.path.length + 1) : p
  }
  const renderers: Paper['renderers'] = {}
  const ownRenderers = map(raw.renderers, 'renderers')
  for (const key of Object.keys(ownRenderers)) if (key !== 'copy' && key !== 'proof') problems.push(`renderers.${key}: a renderer is for copy or proof`)
  for (const mode of ['copy', 'proof'] as const) {
    if (ownRenderers[mode] === undefined || ownRenderers[mode] === null) continue
    const r = map(ownRenderers[mode], `renderers.${mode}`)
    const run = str(r.run, `renderers.${mode}.run`)
    if (!run) { problems.push(`renderers.${mode} needs run:`); continue }
    renderers[mode] = { run, setup: str(r.setup, `renderers.${mode}.setup`), files: list(r.files, `renderers.${mode}.files`).map((f, i) => trimPath(str(f, `renderers.${mode}.files[${i}]`))) }
  }
  const copies: CopyRule[] = list(raw.copies, 'copies').flatMap((c, i): CopyRule[] => {
    const name = `copies[${i}]`
    const rule = typeof c === 'string' ? { glob: c, folder: null, page: null }
      : isMap(c) ? { glob: str(c.glob, `${name}.glob`) ?? '', folder: underRoot(str(c.folder, `${name}.folder`)), page: str(c.page, `${name}.page`) }
        : null
    if (!rule) { problems.push(`${name} should be a folder ("docs/"), a glob ("docs/**/*.md") or {glob, folder, page}`); return [] }
    if (!rule.glob) { problems.push(`${name} needs a glob`); return [] }
    rule.glob = wholeFolder(rule.glob)
    try { globRegex(rule.glob) } catch (e) { problems.push(`${name}: ${e instanceof Error ? e.message : String(e)}`); return [] }
    return [rule]
  })
  const proofs: ProofLine[] = list(raw.proofs, 'proofs').flatMap((p, index): ProofLine[] => {
    const name = `proofs[${index}]`
    const line = typeof p === 'string' ? { index, file: p, title: null, page: null }
      : isMap(p) ? { index, file: str(p.file, `${name}.file`) ?? '', title: str(p.title, `${name}.title`), page: str(p.page, `${name}.page`) }
        : null
    if (!line) { problems.push(`${name} should be a file ("docs/plan.md") or {file, title, page}`); return [] }
    if (!line.file) { problems.push(`${name} needs a file`); return [] }
    return [line]
  })
  const presets: OwnPresets = Object.fromEntries(Object.entries(map(raw.presets, 'presets')).flatMap(([name, words]) => {
    const w = str(words, `presets.${name}`)
    return w ? [[name, w]] : []
  }))
  const paper: Paper = {
    renderers, copies, proofs,
    folder: underRoot(str(raw.folder, 'folder')),
    page: str(raw.page, 'page'),
    presets,
    edits: oneOf(raw.edits, 'edits', ['pull-request', 'main'], 'pull-request'),
    placedBy: raw.placed_by === undefined || raw.placed_by === null ? null : String(raw.placed_by),
    drive: {
      root, proofs: ref(d.proofs, 'drive.proofs'), copies: ref(d.copies, 'drive.copies'),
      folders: list(d.folders, 'drive.folders').flatMap((f, i) => { const r = ref(f, `drive.folders[${i}]`); return r?.path ? [r] : [] }),
    },
  }
  if (problems.length) throw new Error(`paper.yml:\n${problems.map((p) => `  - ${p}`).join('\n')}`)
  return paper
}

/** Take sent proofs off the queue, keeping the file's comments and layout. Highest index first. */
export function dequeue(text: string, indexes: number[]): string {
  const doc = parseDocument(text)
  for (const i of [...indexes].sort((a, b) => b - a)) doc.deleteIn(['proofs', i])
  const seq = doc.get('proofs') as { items?: unknown[]; flow?: boolean } | undefined
  if (seq?.items && !seq.items.length) seq.flow = true
  return String(doc)
}

// ---------------------------------------------------------------------------------------------
// Which files, called what, going where

/**
 * A folder's name stands for every markdown file under it: "docs/" and "docs" both read as
 * "docs/**\/*.md". A name is a folder's when it has no wildcard and doesn't end in .md, since
 * only markdown files are sent and such a name could match none of them.
 */
export function wholeFolder(glob: string): string {
  const name = glob.replace(/\/+$/, '')
  if (!name || name === '.') return '**/*.md'
  return /[*?[]/.test(glob) || /\.md$/i.test(glob) ? glob : `${name}/**/*.md`
}

/** * and ? within one folder, ** across folders, [..] as in a shell. */
export function globRegex(glob: string): RegExp {
  let re = ''
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!
    if (c === '*' && glob[i + 1] === '*') { re += '.*'; i++; if (glob[i + 1] === '/') i++ }
    else if (c === '*') re += '[^/]*'
    else if (c === '?') re += '[^/]'
    else if (c === '[') {
      const j = glob.indexOf(']', i)
      if (j < 0) throw new Error(`the glob "${glob}" has a [ with no ] to close it`)
      re += glob.slice(i, j + 1)
      i = j
    }
    else re += c.replace(/[.+^${}()|\\]/g, '\\$&')
  }
  return new RegExp(`^${re}$`)
}

/** A file's title: its frontmatter title, else its first heading, else its name; before any colon. */
export function titleOf(md: string, file: string): string {
  const fm = (/^---\n([\s\S]*?)\n---\n/.exec(md) ?? [])[1] ?? ''
  const t = /^title:\s*(.+?)\s*$/m.exec(fm)?.[1]?.replace(/^(["'])(.*)\1$/, '$2')
    ?? /^#\s+(.+?)\s*$/m.exec(md.replace(/^---\n[\s\S]*?\n---\n/, ''))?.[1]
    ?? basename(file, '.md')
  return t.split(':')[0].replace(/[\\/]/g, '-').trim() || basename(file, '.md')
}

/**
 * Where a PDF goes. With paper.yml's Drive IDs, the nearest known folder and the folders to make
 * below it; without them, the folder is named by which of the person's settings.json folders it is
 * (documents, copies or proofs), and the script looks up the ID. Nothing to set up for most people.
 */
export interface Place { path: string; folder: FolderRef & { setting?: 'documents' | 'copies' | 'proofs' }; under: string[]; name: string }

export function placeFor(mode: Mode, folder: string | null, name: string, drive: Paper['drive']): Place {
  if (mode === 'proof') {
    return drive.proofs?.id
      ? { path: `${drive.proofs.path}/${name}`, folder: drive.proofs, under: [], name }
      : { path: `${drive.proofs?.path || 'proofs'}/${name}`, folder: { path: drive.proofs?.path || 'proofs', id: '', setting: 'proofs' }, under: [], name }
  }
  if (!folder) {
    return drive.copies?.id
      ? { path: `${drive.copies.path}/${name}`, folder: drive.copies, under: [], name }
      : { path: `${drive.copies?.path || 'copies'}/${name}`, folder: { path: drive.copies?.path || 'copies', id: '', setting: 'copies' }, under: [], name }
  }
  return placeUnder(folder, name, drive)
}

/** A copy's place in a folder under the documents folder ('' for the documents folder itself). */
export function placeUnder(folder: string, name: string, drive: Paper['drive']): Place {
  if (!name.endsWith('.pdf') || name.includes('/')) throw new Error(`not a PDF name: ${name}`)
  const dir = folder ? `${drive.root.path}/${folder}` : drive.root.path
  const known = [drive.root, ...(drive.proofs ? [drive.proofs] : []), ...drive.folders]
    .filter((f) => f.id && (dir === f.path || dir.startsWith(f.path + '/')))
    .sort((a, b) => b.path.length - a.path.length)[0]
  const base = known ?? { path: drive.root.path, id: '', setting: 'documents' as const }
  const under = dir.slice(base.path.length).split('/').filter(Boolean)
  if (under.some((p) => p === '.' || p === '..')) throw new Error(`not a folder path: ${folder}`)
  return { path: `${dir}/${name}`, folder: base, under, name }
}

// ---------------------------------------------------------------------------------------------
// What was sent: freehand/paper.json in the repo

export interface Manifest {
  copies: Record<string, { pdf: string; fingerprint: string; round: number; sent: string; commit: string; artifact: string }>
  rounds: Record<string, number> // "<mode>:<title>": the last round sent from this repo
}

export const emptyManifest = (): Manifest => ({ copies: {}, rounds: {} })

/** What a copy is built from: its words, every local picture it shows, the renderer, and the page it was asked for. */
export function fingerprint(file: string, renderer: string[] = SOURCES, page = ''): string {
  const h = createHash('sha256')
  const text = readFileSync(file, 'utf8')
  h.update(text)
  for (const m of text.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)|<img [^>]*src="([^"]+)"/g)) {
    const src = m[1] || m[2]
    if (/^(https?|data):/.test(src)) continue
    const p = resolve(dirname(file), decodeURI(src))
    h.update(src)
    if (existsSync(p)) h.update(readFileSync(p))
  }
  for (const r of renderer) h.update(readFileSync(r))
  if (page) h.update(`\npage: ${page}`)
  return h.digest('hex').slice(0, 16)
}

/**
 * Whether a file in the repo really is in the repo: not a path that climbs out of it (../../x) and
 * not a link to somewhere else on the computer. What paper.yml names is printed and filed, so a
 * repo must not be able to name a file of yours that it does not hold.
 */
export function insideRepo(repo: string, path: string): boolean {
  const top = realpathSync(repo)
  const at = realpathSync(join(repo, path))
  return at.startsWith(top + sep)
}

function* markdownFiles(repo: string, dir = repo): Generator<string> {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    // Hidden folders count (a repo may keep its notes in one), but not git's, Freehand's own or packages.
    if (['.git', '.github', '.freehand', 'node_modules'].includes(e.name)) continue
    const p = join(dir, e.name)
    if (e.isDirectory()) yield* markdownFiles(repo, p)
    else if (e.name.endsWith('.md') && insideRepo(repo, relative(repo, p))) yield relative(repo, p).split(sep).join('/')
  }
}

export interface Due {
  mode: Mode
  path: string // from the repo root
  title: string
  round: number
  place: Place
  fingerprint?: string
  proof?: number // its index in paper.yml's queue
  /** The page asked for, widest first: the person's usual, the repo's, this entry's. The file's own frontmatter still wins. */
  page?: string
  presets?: OwnPresets
}

export interface Plan { paper: Paper; manifest: Manifest; due: Due[]; repoName: string }

/** The person's own page settings (settings.json), when this computer can read them. A workflow can't. */
export interface Mine { page?: string; presets?: OwnPresets }

export function plan(repo: string, manifest: Manifest, repoName: string, renderer?: string[], mine: Mine = {}): Plan {
  const file = join(repo, 'paper.yml')
  const paper = readPaper(existsSync(file) ? readFileSync(file, 'utf8') : '')
  const presets: OwnPresets = { ...(mine.presets ?? {}), ...paper.presets }
  const ownPresets: { presets?: OwnPresets } = Object.keys(presets).length ? { presets } : {}
  const pageFor = (entry: string | null): { page?: string } => {
    const words = [mine.page, paper.page, entry].filter(Boolean).join(' ')
    try { readPage(words, presets) } catch (e) { throw new Error(`paper.yml: ${(e as Error).message}`) }
    return words ? { page: words } : {}
  }
  const stamp = (page: string | undefined): string => (page || ownPresets.presets ? `${page ?? ''} ${ownPresets.presets ? JSON.stringify(presets) : ''}`.trim() : '')
  const rounds = { ...manifest.rounds }
  const next = (mode: Mode, title: string): number => (rounds[`${mode}:${title}`] = (rounds[`${mode}:${title}`] ?? 0) + 1)
  const due: Due[] = []
  if (paper.copies.length) {
    for (const path of [...markdownFiles(repo)].sort()) {
      const rule = paper.copies.find((r) => globRegex(r.glob).test(path))
      if (!rule) continue
      const title = titleOf(readFileSync(join(repo, path), 'utf8'), path)
      const own = paper.renderers.copy
      const page = own ? {} : pageFor(rule.page)
      const fp = fingerprint(join(repo, path), own ? own.files.map((f) => join(repo, f)) : renderer, own ? '' : stamp(page.page))
      const name = pdfName(title, 'copy', 1)
      const last = manifest.copies[path]
      // A repo's own renderer names its copies, so only what it is built from counts.
      if (last && last.fingerprint === fp && (own || last.pdf === name)) continue
      due.push({ mode: 'copy', path, title, round: next('copy', title), place: placeFor('copy', rule.folder ?? paper.folder, name, paper.drive), fingerprint: fp, ...page, ...(own ? {} : ownPresets) })
    }
  }
  for (const p of paper.proofs) {
    const path = trimPath(p.file)
    if (!existsSync(join(repo, path))) throw new Error(`paper.yml: no file ${path} to proof`)
    if (!insideRepo(repo, path)) throw new Error(`paper.yml: ${path} is not a file in this repo, so it is not sent`)
    // A repo's proofs start with its name, so the e-ink device's proofs folder sorts by where they came from.
    const title = p.title ?? `${repoName} ${titleOf(readFileSync(join(repo, path), 'utf8'), path)}`
    const round = next('proof', title)
    const own = paper.renderers.proof
    const page = own ? {} : pageFor(p.page)
    // What this round is made from, so a placer can tell a round it has already had (src/place.ts).
    const fp = fingerprint(join(repo, path), own ? own.files.map((f) => join(repo, f)) : renderer, own ? '' : stamp(page.page))
    due.push({ mode: 'proof', path, title, round, place: placeFor('proof', null, pdfName(title, 'proof', round), paper.drive), proof: p.index, fingerprint: fp, ...(own ? {} : { ...page, ...ownPresets }) })
  }
  return { paper, manifest, due, repoName }
}

// ---------------------------------------------------------------------------------------------
// Rendering into batches

/** What a renderer leaves: the PDF, its record and its snapshot, in a scratch folder. */
export interface Built { pdf: string; record: string; snapshot: string; parsed: SentRecord; work: string; to?: string }
export type Renderer = (d: Due, o: { repo: string; repoSlug: string; commit: string; date: string; edits: Paper['edits'] }) => Built

/** The real one: render.ts, as a person would run it. */
export const renderWithRenderTs: Renderer = (d, o) => {
  const work = mkdtempSync(join(tmpdir(), 'paper-'))
  const source = `${o.repoSlug.split('/').pop()}: ${d.path}`
  const ref = { kind: 'git', repo: o.repoSlug, path: d.path, commit: o.commit, ...(d.mode === 'proof' ? { edits: o.edits } : {}) }
  const out = execFileSync(process.execPath, [RENDERER, join(o.repo, d.path), `--mode=${d.mode}`, `--title=${d.title}`, `--source=${source}`, // --name=value: a title may start with a dash
    `--version=commit ${o.commit.slice(0, 7)}`, `--source-ref=${JSON.stringify(ref)}`, `--round=${d.round}`, `--date=${o.date}`, `--out=${work}`,
    ...(d.page ? [`--page-default=${d.page}`] : []), ...(d.presets ? [`--presets=${JSON.stringify(d.presets)}`] : [])],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
  const parsed = JSON.parse(out.trim().split('\n').pop()!) as SentRecord
  return { pdf: join(work, parsed.pdf), record: join(work, `${parsed.name}.json`), snapshot: join(work, parsed.snapshot), parsed, work }
}

/**
 * A repo's own renderer (RepoRenderer above). It makes only the PDF; the record and snapshot are
 * Freehand's, so freehand-apply reads its marks like any other.
 */
export function repoRenderer(r: RepoRenderer): Renderer {
  return (d, o) => {
    const work = mkdtempSync(join(tmpdir(), 'paper-'))
    const out = execFileSync('bash', ['-c', `${r.run} "$@"`, 'renderer', join(o.repo, d.path), '--mode', d.mode, '--title', d.title,
      '--round', String(d.round), '--date', o.date, '--out', work], { cwd: o.repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
    const said = JSON.parse(out.trim().split('\n').pop()!) as { pdf: string; pages: number; to?: string; done_page?: number }
    const pdf = resolve(o.repo, said.pdf)
    if (!existsSync(pdf)) throw new Error(`the renderer said ${said.pdf}, which isn't there`)
    const md = readFileSync(join(o.repo, d.path), 'utf8')
    const parsed = buildRecord({
      title: d.title, mode: d.mode, round: d.round, date: o.date, sentAt: new Date().toISOString(),
      source: { label: `${o.repoSlug.split('/').pop()}: ${d.path}`, kind: 'git', repo: o.repoSlug, path: d.path, commit: o.commit, ...(d.mode === 'proof' ? { edits: o.edits } : {}) },
      version: `commit ${o.commit.slice(0, 7)}`, pages: said.pages, images: [],
      sha256: createHash('sha256').update(readFileSync(pdf)).digest('hex'), madeBy: 'repo-renderer',
    })
    parsed.pdf = d.mode === 'copy' && said.to ? basename(said.to) : basename(pdf)
    if (d.mode === 'proof' && said.done_page) parsed.done_page = said.done_page
    writeFileSync(join(work, `${parsed.name}.json`), JSON.stringify(parsed, null, 2) + '\n')
    writeFileSync(join(work, parsed.snapshot), snapshot(md, []))
    return { pdf, record: join(work, `${parsed.name}.json`), snapshot: join(work, parsed.snapshot), parsed, work, ...(d.mode === 'copy' && said.to ? { to: said.to } : {}) }
  }
}

/** Run the setup of each repo renderer that has something to render. */
export function setupRenderers(p: Plan, repo: string, log: (s: string) => void = console.log): void {
  for (const mode of ['copy', 'proof'] as const) {
    const r = p.paper.renderers[mode]
    if (!r?.setup || !p.due.some((d) => d.mode === mode)) continue
    log(`setting up the ${mode} renderer: ${r.setup}`)
    execFileSync('bash', ['-c', r.setup], { cwd: repo, stdio: 'inherit' })
  }
}

export interface Entry extends Place {
  file: string
  record: string
  snapshot: string
  record_name: string
  source: string
  mode: Mode
  commit: string
  pages: number | null
  done_page: number | null
  fingerprint?: string
}

export interface Rendered { batches: number; failed: string[]; deferred: number; sent: Due[] }

export function render(p: Plan, o: { repo: string; out: string; prefix: string; repoSlug: string; commit: string; date: string; now?: Date; renderer?: Renderer; log?: (s: string) => void }): Rendered {
  const { repo, out, prefix, commit } = o
  const own = { copy: p.paper.renderers.copy && repoRenderer(p.paper.renderers.copy), proof: p.paper.renderers.proof && repoRenderer(p.paper.renderers.proof) }
  const pick = (d: Due): Renderer => o.renderer ?? own[d.mode] ?? renderWithRenderTs
  const log = o.log ?? console.log
  const sentAt = (o.now ?? new Date()).toISOString().replace(/\.\d{3}Z$/, 'Z')
  const batches: { n: number; bytes: number; entries: Entry[] }[] = []
  const failed: string[] = []
  const sent: Due[] = []
  let deferred = 0
  const room = (bytes: number) => {
    let b = batches[batches.length - 1]
    if (!b || (b.bytes + bytes > BATCH_BYTES && b.entries.length)) {
      if (batches.length >= MAX_BATCHES) return null
      b = { n: batches.length + 1, bytes: 0, entries: [] }
      batches.push(b)
      mkdirSync(join(out, String(b.n)), { recursive: true })
    }
    return b
  }

  const manifest = p.manifest
  for (const d of p.due) {
    let built: Built | null = null
    try {
      built = pick(d)(d, { repo, repoSlug: o.repoSlug, commit, date: o.date, edits: p.paper.edits })
      // A repo's renderer may name its copy: then that is its place, and its name never changes.
      if (built.to) {
        const to = trimPath(built.to)
        d.place = placeUnder(to.includes('/') ? to.slice(0, to.lastIndexOf('/')) : '', basename(to), p.paper.drive)
      }
      const bytes = statSync(built.pdf).size
      if (bytes > 45e6) throw new Error(`the PDF is ${Math.round(bytes / 1e6)} MB, too big for one download into Apps Script`)
      const b = room(bytes)
      if (!b) { deferred++; continue }
      const n = String(b.entries.length + 1).padStart(3, '0')
      const dir = join(out, String(b.n))
      copyFileSync(built.pdf, join(dir, `${n}.pdf`))
      copyFileSync(built.record, join(dir, `${n}.json`))
      copyFileSync(built.snapshot, join(dir, `${n}.md`))
      b.bytes += bytes
      const artifact = `${prefix}-${b.n}`
      b.entries.push({
        file: `${n}.pdf`, record: `${n}.json`, snapshot: `${n}.md`, record_name: built.parsed.name, source: d.path, mode: d.mode, ...d.place,
        commit, pages: built.parsed.pages, done_page: built.parsed.done_page, ...(d.fingerprint ? { fingerprint: d.fingerprint } : {}),
      })
      manifest.rounds[`${d.mode}:${d.title}`] = d.round
      if (d.mode === 'copy') manifest.copies[d.path] = { pdf: d.place.name, fingerprint: d.fingerprint!, round: d.round, sent: sentAt, commit, artifact }
      sent.push(d)
      log(`${d.mode.padEnd(5)} ${d.path} → ${d.place.path} (${built.parsed.pages} pages, ${artifact})`)
    } catch (e) {
      failed.push(`${d.mode} ${d.path}: ${(e as Error).message}`)
    } finally {
      if (built) rmSync(built.work, { recursive: true, force: true })
    }
  }
  for (const b of batches) {
    writeFileSync(join(out, String(b.n), 'paper-batch.json'),
      JSON.stringify({ paper: 1, artifact: `${prefix}-${b.n}`, commit, created: sentAt, entries: b.entries }, null, 2) + '\n')
  }
  if (deferred) log(`${deferred} more wait for the next run (at most ${MAX_BATCHES} artifacts of ${BATCH_BYTES / 1e6} MB a run)`)
  return { batches: batches.length, failed, deferred, sent }
}

/** Write down what went: the manifest, and paper.yml without the proofs that were sent. */
export function record(repo: string, manifestPath: string, manifest: Manifest, sent: Due[]): void {
  mkdirSync(dirname(join(repo, manifestPath)), { recursive: true })
  const copies = Object.fromEntries(Object.entries(manifest.copies).sort(([a], [b]) => a.localeCompare(b)))
  const rounds = Object.fromEntries(Object.entries(manifest.rounds).sort(([a], [b]) => a.localeCompare(b)))
  writeFileSync(join(repo, manifestPath), JSON.stringify({ copies, rounds }, null, 2) + '\n')
  const proofs = sent.filter((d) => d.proof !== undefined).map((d) => d.proof!)
  if (proofs.length) {
    const file = join(repo, 'paper.yml')
    writeFileSync(file, dequeue(readFileSync(file, 'utf8'), proofs))
  }
}

// ---------------------------------------------------------------------------------------------

/**
 * What is due, in a line and a list. `leftTo` is why this run sends nothing although something is
 * due (another sender has this repo), and `planning` is --plan: nothing is sent, so nothing says it was.
 */
export function summary(p: Pick<Plan, 'due'>, o: { planning: boolean; leftTo?: string | null }): string {
  const copies = p.due.filter((d) => d.mode === 'copy').length
  const proofs = p.due.length - copies
  const what = `${copies} cop${copies === 1 ? 'y' : 'ies'} and ${proofs} proof${proofs === 1 ? '' : 's'}`
  const list = p.due.map((d) => `- ${d.mode}: ${d.path} → ${d.place.path}`)
  if (!p.due.length) return 'Nothing is due: every copy is current, and no proof is waiting.'
  if (o.planning) return [`Due: ${what}.${o.leftTo ? ` Not sent from here: ${o.leftTo}` : ''}`, ...list].join('\n')
  return [o.leftTo ? `Nothing sent from here: ${o.leftTo} Due: ${what}.` : `Sending ${what} to paper.`, ...list].join('\n')
}

/**
 * The workflow file in this repo that calls Send to paper (its path from the repo's root), or null.
 * A line that is commented out doesn't count.
 */
export function workflowFor(repo: string): string | null {
  const dir = join(repo, '.github', 'workflows')
  if (!existsSync(dir)) return null
  for (const name of readdirSync(dir).sort()) {
    if (!/\.ya?ml$/.test(name)) continue
    if (/^\s*uses:\s*\S*\/send-to-paper\.yml(@\S+)?\s*(#.*)?$/m.test(readFileSync(join(dir, name), 'utf8'))) return `.github/workflows/${name}`
  }
  return null
}

/** Whether an older paper.yml keeps the workflow off: a placed_by line that says anything but `workflow`. */
export function leftToAComputer(paper: Pick<Paper, 'placedBy'>): boolean {
  return paper.placedBy !== null && paper.placedBy !== 'workflow'
}

/**
 * Why this run should send nothing, or null when it should send. `here` is a computer (--place);
 * `unlessWorkflow` is the watcher asking, which leaves a repo to the workflow that has it.
 */
export function leftTo(paper: Pick<Paper, 'placedBy'>, o: { here: boolean; unlessWorkflow: boolean; workflow: string | null }): string | null {
  if (!o.here) {
    return leftToAComputer(paper)
      ? `paper.yml says placed_by: ${paper.placedBy}, which leaves this repo to a computer. placed_by is going away: remove this workflow to keep sending from a computer, or remove the line to send from GitHub.`
      : null
  }
  if (o.unlessWorkflow && o.workflow && !leftToAComputer(paper)) {
    return `this repo has the Send to paper workflow (${o.workflow}), so GitHub sends it on every push. \`freehand send\` in the repo still sends from this computer.`
  }
  return null
}

/** The person's date, for the footer and the record: PAPER_TIME_ZONE, else UTC. */
export function localDate(timeZone = process.env.PAPER_TIME_ZONE || 'UTC', d = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(d)
}

/** owner/name: GITHUB_REPOSITORY in CI, else the origin remote, else the folder's name. */
function slugFor(repo: string): string {
  if (process.env.GITHUB_REPOSITORY) return process.env.GITHUB_REPOSITORY
  try { return slugOf(execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) } catch { return basename(repo) }
}

async function main(argv: readonly string[]): Promise<void> {
  const given = readArgs(argv, { valued: ['--place', '--settings', '--out', '--prefix'], flags: ['--plan', '--setup', '--no-own-renderers', '--unless-workflow'] })
  if (given.has('--help')) { console.log(notesOf(import.meta.url)); return }
  if (given.rest.length) throw new UsageError(`paper sends what this repo's paper.yml has due, and takes no file ("${given.rest[0]}")`)
  const opt = given.opt
  const repo = process.cwd()
  const repoSlug = slugFor(repo)
  const manifestPath = process.env.PAPER_MANIFEST || 'freehand/paper.json'
  const manifest: Manifest = existsSync(join(repo, manifestPath))
    ? { ...emptyManifest(), ...JSON.parse(readFileSync(join(repo, manifestPath), 'utf8')) as Partial<Manifest> }
    : emptyManifest()
  const drive = opt('--place')
  // Rounds are counted in the sent folder too, so a lost freehand/paper.json never starts a title over at round 1.
  if (drive) {
    for (const name of sentNames(expand(drive), opt('--settings'))) {
      const sent = parseRecordName(name)
      if (sent) manifest.rounds[`${sent.mode}:${sent.title}`] = Math.max(manifest.rounds[`${sent.mode}:${sent.title}`] ?? 0, sent.round)
    }
  }
  // On a computer the person's settings are at hand, so their usual page and their own presets apply.
  const mine = drive ? readMine(opt('--settings') ? expand(opt('--settings')!) : settingsFile(expand(drive))) : {}
  const p = plan(repo, manifest, repoSlug.split('/').pop()!, undefined, mine)
  // Each sender is chosen where it is set up; this only keeps two of them off the same repo.
  const why = leftTo(p.paper, { here: !!drive, unlessWorkflow: given.has('--unless-workflow'), workflow: workflowFor(repo) })
  const text = summary(p, { planning: given.has('--plan'), leftTo: why })
  console.log(text)
  const output = (s: string): void => { if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, s) }
  if (given.has('--setup')) {
    if (!why) setupRenderers(p, repo)
    return
  }
  if (given.has('--plan')) {
    const copies = p.due.filter((d) => d.mode === 'copy').length
    output(`copies=${copies}\nproofs=${p.due.length - copies}\nlive=${!why && p.due.length > 0}\n`)
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + '\n')
    return
  }
  if (why || !p.due.length) return
  // A repo's own renderer is the repo's code. Someone at the keyboard chose to run it; the watcher
  // runs it only for the repos its config allows, whatever commit happens to be checked out.
  if (given.has('--no-own-renderers') && p.due.some((due) => p.paper.renderers[due.mode])) {
    throw new Error("this repo's paper.yml has a renderer of its own, which runs the repo's code. The watcher runs one only for the repos listed under run_renderers: in its config. Add this repo there, or send it yourself with `freehand send`.")
  }
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim()
  if (drive) {
    const here = { repo, repoSlug, commit, manifestPath, drive: expand(drive), settings: opt('--settings') }
    // A device that is sent to directly (a reMarkable) is reached through its cloud or its cable, not a synced folder.
    return deviceNamed(tabletIn(here.settings ? expand(here.settings) : settingsFile(here.drive))).sends === 'direct' ? await placeHereOnTablet(p, here) : placeHere(p, here)
  }
  const out = opt('--out')
  if (!out) throw new Error('--out <dir> is needed to render')
  const prefix = opt('--prefix') || `paper-${commit.slice(0, 7)}`
  const r = render(p, { repo, out, prefix, repoSlug, commit, date: localDate() })
  record(repo, manifestPath, p.manifest, r.sent)
  // A file that would not render must not hold back the rest: they are uploaded and recorded, and
  // the workflow fails at its very end (failed=N), so GitHub still emails the person.
  output(`prefix=${prefix}\nbatches=${r.batches}\nfailed=${r.failed.length}\n`)
  if (r.failed.length) {
    console.error(`Failed:\n${r.failed.map((f) => `- ${f}`).join('\n')}`)
    if (!process.env.GITHUB_OUTPUT) process.exitCode = 1
  }
}

/** The names of the records already in the sent folder, or none when the drive has no settings to find it with. */
function sentNames(drive: string, settings: string | undefined): string[] {
  try {
    const { sent } = localFolders(drive, settings ? expand(settings) : undefined)
    return existsSync(sent) ? readdirSync(sent).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)) : []
  } catch {
    return [] // placing says what's wrong with the settings
  }
}

function readMine(file: string): Mine {
  if (!existsSync(file)) return {}
  const s = JSON.parse(readFileSync(file, 'utf8')) as Mine
  return { ...(typeof s.page === 'string' ? { page: s.page } : {}), ...(s.presets ? { presets: s.presets } : {}) }
}

/** What `placeHere` and `placeHereOnTablet` are given. */
interface HereOptions { repo: string; repoSlug: string; commit: string; manifestPath: string; drive: string; settings?: string; renderer?: Renderer; log?: (s: string) => void }

/** Renders what is due into `out` exactly as CI does. */
function renderHere(p: Plan, o: HereOptions, folders: ReturnType<typeof localFolders>, out: string, log: (s: string) => void): ReturnType<typeof render> {
  setupRenderers(p, o.repo)
  const date = localDate(process.env.PAPER_TIME_ZONE || folders.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone)
  return render(p, { repo: o.repo, out, prefix: `local-${o.commit.slice(0, 7)}`, repoSlug: o.repoSlug, commit: o.commit, date, log, ...(o.renderer ? { renderer: o.renderer } : {}) })
}

/**
 * On a computer: render exactly as CI does, then place the batches on disk as the script would
 * after downloading them (cli/place.ts), and record what was sent. Nothing leaves the computer
 * except through the sync app. The record is left uncommitted, for the person to commit.
 */
export function placeHere(p: Plan, o: HereOptions): void {
  const log = o.log ?? console.log
  const folders = localFolders(o.drive, o.settings ? expand(o.settings) : undefined)
  const out = mkdtempSync(join(tmpdir(), 'freehand-paper-'))
  try {
    const r = renderHere(p, o, folders, out, log)
    settleHere(p, o, r, placeBatches(out, folders, log), log)
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
}

/** As placeHere, onto the device itself (a reMarkable, through its cloud or its cable): the records are filed once the PDFs are sent. */
export async function placeHereOnTablet(p: Plan, o: HereOptions & { tablet?: TabletOptions }): Promise<void> {
  const log = o.log ?? console.log
  const folders = localFolders(o.drive, o.settings ? expand(o.settings) : undefined)
  const out = mkdtempSync(join(tmpdir(), 'freehand-paper-'))
  try {
    const r = renderHere(p, o, folders, out, log)
    const tablet = await openTablet(folders, o.tablet)
    settleHere(p, o, r, await placeBatchesOnTablet(out, folders, tablet, log), log)
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
}

/** After placing: what the placer found it had already had is not a round, so its number goes back, and what was sent is recorded. */
function settleHere(p: Plan, o: HereOptions, r: ReturnType<typeof render>, placed: { path: string; placed: { unchanged?: true } }[], log: (s: string) => void): void {
  // A copy is then noted as current. A proof's line stays in paper.yml, where a pull (if another sender
  // sent it) or the person takes it off.
  const same = new Set(placed.filter((x) => x.placed.unchanged).map((x) => x.path))
  const repeated = r.sent.filter((d) => same.has(d.place.path))
  for (const d of repeated) {
    const key = `${d.mode}:${d.title}`
    if (d.round > 1) p.manifest.rounds[key] = d.round - 1
    else delete p.manifest.rounds[key]
    if (d.mode === 'copy') p.manifest.copies[d.path] = { ...p.manifest.copies[d.path]!, round: Math.max(d.round - 1, 1) }
    else log(`${d.path} is still under proofs: in paper.yml. Take the line off, or pull if another computer or GitHub sent it.`)
  }
  record(o.repo, o.manifestPath, p.manifest, r.sent.filter((d) => !(d.mode === 'proof' && repeated.includes(d))))
  if (repeated.length) log(`${r.sent.length - repeated.length} sent. ${repeated.length} already on the device, and left as ${repeated.length === 1 ? 'it was' : 'they were'}.`)
  if (r.failed.length) {
    console.error(`Failed:\n${r.failed.map((f) => `- ${f}`).join('\n')}`)
    process.exitCode = 1
  }
}

if (import.meta.main) await runCommand('paper', () => main(process.argv.slice(2)), [Error])
