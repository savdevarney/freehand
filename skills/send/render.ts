#!/usr/bin/env node
/**
 * freehand-send's renderer for markdown: one file in, one PDF out, shaped for marking up by hand.
 *
 *   node skills/send/render.ts <file.md> --mode proof|copy --title <title> --source <label> --version <id>
 *                       --source-ref <json> [--images <tag,tag,...>] [--round <n>] [--date YYYY-MM-DD] [--out <dir>]
 *                       [--page <words>] [--page-default <words>] [--presets <json>] [--place <drive> [--settings <file>] [--folder <path>]]
 *   node skills/send/render.ts <Doc name.md> --doc <the Google Doc's link> [--mode proof|copy] --place <drive>
 *
 * --doc is for a Google Doc you downloaded as markdown (in Docs: File, Download, Markdown): give
 * the Doc's link, and the record names the Doc as the source, so the marks go back to it. The
 * title is the file's name unless --title says otherwise, and the version is the day it was
 * exported (--revision <id> records the Doc's revision ID too, if you have it). Nothing is fetched
 * from Google: the link only says where the words came from.
 *
 * A proof sent with --place and no --round is the next round of its title: one more than the last
 * in the sent folder. So sending the same file again, after an edit, makes `proof 2`.
 *
 * --page picks the page, in a few words: a preset (study, article, edit, worksheet, reference) and
 * what to change (margin or no-margin, room or no-room; small, medium, large, huge; tight, normal,
 * open, double; left, right). "article", "study large left". The words are layered, widest first:
 * "page" in settings.json (when --place or --settings names one), --page-default (a repo's
 * paper.yml), the file's own frontmatter (freehand: {page: worksheet}), then --page. Your own
 * presets come from "presets" in settings.json, and from --presets <json>. With nothing said,
 * the page is study: a wide margin for notes on the right. A proof needs somewhere to write.
 *
 * For markdown (in git or anywhere), and as an agent's fallback for a Google Doc when the person
 * hasn't installed the freehand script (export the Doc as markdown first). With the script, a
 * Doc's PDF comes from Google's own export instead (script/main.ts); both follow src/core.ts, so
 * they're named, labelled, laid out and recorded alike.
 *
 * Writes three files to --out with the record's base name, and prints the record as one line:
 *   <pdf>          a proof: "<title> (proof <n>, <date>).pdf"; a copy: "<title>.pdf"
 *   <name>.json    the record (src/core.ts, SentRecord)
 *   <name>.md      the snapshot: the words as the pages show them, images as {{image:<tag>}}
 * Same input and date, same PDF bytes. Exits 1 if an image didn't load.
 *
 * --place puts the PDF straight on the device, through the folders a sync app keeps on disk (where
 * the top of the drive is, for example ~/Library/CloudStorage/GoogleDrive-<account>/My Drive): a proof
 * in the proofs folder, a copy in the copies folder or in --folder under the documents folder, and
 * the record and snapshot in sent/. The rules are the freehand script's own (cli/place.ts).
 */
import { readFileSync, readdirSync, writeFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { basename, dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { marked } from 'marked'
import { PDFDocument } from 'pdf-lib'
import {
  DONE_PAGE, buildRecord, checkPage, cleanMarkdown, docId, footerLabel, nextRound, pageLayout, pdfName, readPage, recordName,
  resolvePage, snapshot, type Mode, type OwnPresets, type PageOptions, type SourceRef,
} from '../../src/core.ts'
import { parse as parseYaml } from 'yaml'
import { expand, localFolders, placeRendered, settingsFile } from '../../cli/place.ts'

// Playwright's Chromium is installed with the machine, not this package; only what's used is typed.
interface Tab { goto(url: string, o: { waitUntil: 'load' }): Promise<unknown>; evaluate<T>(fn: () => T): Promise<T>; pdf(o: object): Promise<Uint8Array> }
interface Browser { newPage(): Promise<Tab>; close(): Promise<void> }
const { chromium } = createRequire(import.meta.url)('playwright') as { chromium: { launch(): Promise<Browser> } }

const args = process.argv.slice(2)
const opt = (name: string): string | undefined => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined }
const file = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')))
const mode = opt('--mode') ?? 'proof'
const date = opt('--date') ?? new Date().toISOString().slice(0, 10)
const place = opt('--place')
// A Google Doc downloaded as markdown: the file is named for the Doc, and the Doc is the source.
const doc = opt('--doc')
const docIs = doc === undefined ? null : docId(doc)
if (doc !== undefined && (!docIs || opt('--source-ref'))) {
  console.error(docIs ? '--doc names the source: leave --source-ref out' : `--doc takes a Google Doc's link or ID, not "${doc}"`)
  process.exit(2)
}
const title = opt('--title') ?? (docIs && file ? basename(file).replace(/\.md$/i, '') : undefined)
const sourceLabel = opt('--source') ?? (docIs ? title : undefined)
const version = opt('--version') ?? (docIs ? `exported ${date}` : 'unversioned')
/** With --place and no --round, a proof is the next round of its title, counted from the sent folder. */
function roundFor(): number {
  if (opt('--round') !== undefined) return Number(opt('--round'))
  if (!place || mode !== 'proof' || !title) return 1
  try {
    const { sent } = localFolders(expand(place), opt('--settings') ? expand(opt('--settings')!) : undefined)
    return nextRound(title, 'proof', existsSync(sent) ? readdirSync(sent).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)) : [])
  } catch {
    return 1 // no settings to find the sent folder with: placing says so, below
  }
}
const round = roundFor()
const outDir = resolve(opt('--out') ?? (place ? mkdtempSync(join(tmpdir(), 'freehand-render-')) : '.'))
const tags = (opt('--images') ?? '').split(',').map((t) => t.trim()).filter(Boolean)
if (!file || !existsSync(file) || !title || !sourceLabel || (mode !== 'proof' && mode !== 'copy') || !(round >= 1)) {
  console.error('usage: node skills/send/render.ts <file.md> --mode proof|copy --title <title> --source <label> --version <id> --source-ref <json> [--images <tags>] [--round <n>] [--date YYYY-MM-DD] [--out <dir>] [--page <words>] [--page-default <words>] [--presets <json>] [--place <drive> [--settings <file>] [--folder <path>]]\n       node skills/send/render.ts <Doc name.md> --doc <the Google Doc\'s link> [--mode proof|copy] --place <drive>')
  process.exit(2)
}
const m: Mode = mode
const text = readFileSync(file, 'utf8')

/** What the file says of itself: `freehand: {page: worksheet}` in its frontmatter. */
function ownPage(markdown: string): string | undefined {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(markdown)
  if (!m) return undefined
  try {
    const page = ((parseYaml(m[1]) as { freehand?: { page?: unknown } } | null)?.freehand)?.page
    return typeof page === 'string' ? page : undefined
  } catch {
    return undefined // someone else's frontmatter, in a shape we don't read
  }
}

let choice: PageOptions
try {
  const settingsPath = opt('--settings') ? expand(opt('--settings')!) : place ? settingsFile(expand(place)) : null
  const mine = (settingsPath && existsSync(settingsPath) ? JSON.parse(readFileSync(settingsPath, 'utf8')) : {}) as { page?: string; presets?: OwnPresets }
  const own: OwnPresets = { ...(mine.presets ?? {}), ...(JSON.parse(opt('--presets') ?? '{}') as OwnPresets) }
  choice = resolvePage([mine.page, opt('--page-default'), ownPage(text), opt('--page')].map((words) => readPage(words, own)))
  checkPage(m, choice)
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e))
  process.exit(2)
}
const PAGE = pageLayout(choice)
const source = (docIs
  ? { label: sourceLabel, kind: 'google-doc', id: docIs, revision: opt('--revision') ?? version }
  : { label: sourceLabel, ...JSON.parse(opt('--source-ref') ?? '{"kind":"file"}') }) as SourceRef
if (source.kind === 'file' && !('path' in source)) Object.assign(source, { path: file })
mkdirSync(outDir, { recursive: true })

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c)
const name = recordName(title, m, round, date)
const label = footerLabel({ source: sourceLabel, mode: m, round, date, version })
const md = cleanMarkdown(text)

// Images: data URIs and web addresses pass through; relative paths resolve from the file's folder.
const body = (marked.parse(md) as string).replace(/<img src="(?!https?:|file:|data:)([^"]+)"/g,
  (_, src: string) => `<img src="${pathToFileURL(resolve(dirname(resolve(file)), decodeURIComponent(src))).href}"`)

const css = `
  body { font-family: Charter, 'Bitstream Charter', 'Liberation Serif', 'DejaVu Serif', serif;
         font-size: ${PAGE.fontPt}pt; line-height: ${PAGE.lineHeight}; color: #111; }
  h1 { font-size: 18pt; line-height: 1.25; margin: 0 0 0.6em; }
  h2 { font-size: 14pt; line-height: 1.3; margin: 1.4em 0 0.4em; }
  h3 { font-size: 12pt; margin: 1.2em 0 0.3em; }
  td, th, pre, .done-page { line-height: ${Math.min(PAGE.lineHeight, 1.7)}; }
  p, li { margin: 0 0 0.75em; }
  ul, ol { padding-left: 1.2em; }
  img { max-width: 100%; display: block; margin: 0.6em 0; break-inside: avoid; }
  code { font-family: 'DejaVu Sans Mono', monospace; font-size: 0.85em; }
  pre { white-space: pre-wrap; font-size: 0.85em; }
  hr { border: none; border-top: 1px solid #999; margin: 1.2em 0; }
  table { border-collapse: collapse; font-size: 0.9em; } td, th { border: 1px solid #999; padding: 2px 6px; }
  tr, pre, blockquote { break-inside: avoid; }
  .done-page { break-before: page; }
  .hint { font-size: 9pt; color: #444; border-left: 3px solid #999; padding-left: 0.6em; }
  .box { display: inline-block; width: 0.6in; height: 0.6in; border: 2.5px solid #111; vertical-align: middle; }
  .done { font-size: 17pt; font-weight: bold; margin-left: 0.25in; vertical-align: middle; }
  ${PAGE.room ? `/* Room under each section: before every heading, an empty section's too, but not between a heading and its parent. */
  body > * + :is(h1, h2, h3, h4) { margin-top: ${PAGE.room}in; }
  body > h1 + :is(h2, h3, h4), body > h2 + :is(h3, h4), body > h3 + h4 { margin-top: 0.4em; }
  .room { height: ${PAGE.room}in; }` : ''}
`
const hasTitle = /^\s*#\s/.test(md)
const donePage = m === 'proof'
  ? `<section class="done-page"><h1>${esc(DONE_PAGE.heading)}</h1><p>${esc(DONE_PAGE.body)}</p>
     <p style="margin: 0.5in 0"><span class="box"></span><span class="done">${esc(DONE_PAGE.box)}</span></p>
     <div class="hint">${esc(DONE_PAGE.hint(sourceLabel))}</div></section>`
  : ''
const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${css}</style></head>
  <body>${hasTitle ? '' : `<h1>${esc(title)}</h1>`}${body}${PAGE.room ? '<div class="room"></div>' : ''}${donePage}</body></html>`

const inch = (n: number): string => `${n}in`
let browser: Browser
try { browser = await chromium.launch() } catch (e) {
  if (!/Executable doesn't exist/.test((e as Error).message)) throw e
  console.error('Freehand prints with Chromium, and it isn\'t installed yet. Get it once:\n  cd "$(npm root -g)/@savdevarney/freehand" && npx playwright install chromium\n(in a clone of Freehand: npx playwright install chromium)')
  process.exit(1)
}
const work = mkdtempSync(join(tmpdir(), 'freehand-send-'))
let bytes: Uint8Array
let pages = 0
try {
  const tab = await browser.newPage()
  writeFileSync(join(work, 'page.html'), html) // from a file, so file:// images load
  await tab.goto(pathToFileURL(join(work, 'page.html')).href, { waitUntil: 'load' })
  const broken = await tab.evaluate(() => [...document.images].filter((i) => !i.complete || i.naturalWidth === 0).length)
  if (broken) { console.error(`${broken} image(s) did not load`); process.exitCode = 1 }
  const raw = await tab.pdf({
    width: inch(PAGE.width), height: inch(PAGE.height), printBackground: true,
    margin: { top: inch(PAGE.margin.top), right: inch(PAGE.margin.right), bottom: inch(PAGE.margin.bottom), left: inch(PAGE.margin.left) },
    displayHeaderFooter: true, headerTemplate: '<div></div>',
    footerTemplate: `<div style="font-size:6.5pt;color:#777;width:100%;padding:0 ${inch(Math.min(PAGE.margin.left, PAGE.margin.right))};display:flex;justify-content:space-between;font-family:sans-serif">
      <span>${esc(label)}</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`,
  })
  // Fixed metadata dates, so the same input and date give the same bytes.
  const pdf = await PDFDocument.load(raw)
  pdf.setTitle(name)
  pdf.setSubject(label)
  pdf.setCreationDate(new Date(`${date}T00:00:00Z`))
  pdf.setModificationDate(new Date(`${date}T00:00:00Z`))
  bytes = await pdf.save()
  pages = pdf.getPageCount()
} finally {
  await browser.close()
  rmSync(work, { recursive: true, force: true })
}

const record = buildRecord({
  title, mode: m, round, date, sentAt: new Date().toISOString(), source, version, pages,
  images: tags, sha256: createHash('sha256').update(bytes).digest('hex'), madeBy: 'freehand-render', page: choice,
})
writeFileSync(join(outDir, pdfName(title, m, round, date)), bytes)
writeFileSync(join(outDir, `${name}.md`), snapshot(md, tags))
writeFileSync(join(outDir, `${name}.json`), JSON.stringify(record, null, 2) + '\n')
console.log(JSON.stringify(record))
if (place) {
  const folders = localFolders(expand(place), opt('--settings') ? expand(opt('--settings')!) : undefined)
  placeRendered(join(outDir, pdfName(title, m, round, date)), name, m, folders, opt('--folder') ?? null, (l) => console.error(l))
  if (!opt('--out')) rmSync(outDir, { recursive: true, force: true })
}
