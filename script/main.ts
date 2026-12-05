/**
 * freehand: the one Apps Script everyone installs. It runs as you, in your Google account.
 *
 * Every minute it checks the e-ink device's folders for new pages and marks and hands them to your AI
 * (the watcher, watch.ts), and does the requests waiting in its inbox. Every five minutes it looks
 * for Google Docs tagged with a "freehand:" line in their Drive description and sends the ones that
 * need it.
 *
 * Sending a Doc is deterministic, so it happens here, not in an AI: copy the Doc, lay the copy
 * out for the e-ink device (page, margins, spacing, images scaled to fit, a footer naming the source
 * and round, a Done page on a proof), export it with Google's own PDF export, file the PDF, the
 * record and the snapshot, update the tag, and trash the copy. Your Doc itself is never changed,
 * except for its description line. Google's Docs API can't resize images that are already in a
 * Doc (tested 2026-11-30), which is why this is a script and not an agent's connector calls.
 *
 * An agent asks by dropping a JSON request into the inbox folder ({"op":"send","docId":"...",
 * "mode":"proof"}); the answer appears beside it as <name>.done.json within about a minute.
 *
 * Every minute it also places the PDFs a repo's "Send to paper" workflow rendered from markdown,
 * pulled from that repo's workflow artifacts (paper.ts): git to paper with no laptop open.
 *
 * Names, labels, the Done page wording, the record and the tag line come from src/core.ts, which
 * the Node renderer shares. Build: `npm run build` writes dist/Code.js (paste it, or clasp push).
 */

import {
  DONE_PAGE, POINTS_PER_INCH, buildRecord, checkPage, countPdfPages, footerLabel, folderPath, nextRound,
  pageLayout, parseTag, pdfName, readPage, recordName, resolvePage, snapshot, textWidthPt, withTag,
  type Mode, type OwnPresets, type PageLayout, type SentRecord, type Tag,
} from '../src/core.ts'
import { dispatch, watchTablet, watcherConfigured, watcherStatus } from './watch.ts'
import { ALIVE_FILE, handedOff } from '../src/watch.ts'
import { firstLive, paperConfigured, paperRepos, paperStatus, pullPaper } from './paper.ts'
export { allowThisDoc, onDocsHomepage, onFileScopeGranted, sendFromPanel } from './panel.ts'

/** How often the inbox is checked is the trigger's (every minute); tags are checked this often. */
const SCAN_EVERY_MS = 5 * 60 * 1000
/** A copy is rebuilt only once its Doc has been left alone this long, not mid-writing. */
const COPY_QUIET_MS = 30 * 60 * 1000
const ANSWERS_KEPT_MS = 24 * 60 * 60 * 1000
const DOC_MIME = 'application/vnd.google-apps.document'

interface FolderRef { folderId: string }
interface Settings {
  freehand: 1
  tablet: string
  documents?: FolderRef
  proofs: FolderRef
  copies: FolderRef
  sent: FolderRef
  inbox?: FolderRef
  /** The person's time zone (IANA, for example Europe/Paris), for the dates on what is sent. Default: the script's, UTC as shipped. */
  timeZone?: string
  /** The person's usual page, in words ("study left"), and presets of their own, by name. */
  page?: string
  presets?: OwnPresets
}

interface SendRequest { docId: string; mode?: Mode; folder?: string; page?: string }

type Request =
  | ({ op: 'send' } & SendRequest)
  | { op: 'scan' }
  | { op: 'clear'; fileIds: string[] }
  | { op: 'paper' }

// ---------------------------------------------------------------------------------------------
// Entry points (each becomes a top-level function in dist/Code.js)

/**
 * Run once: checks the settings, makes the inbox, and installs the every-minute trigger. The
 * watcher keeps a LAST_SEEN copied from an old install, so nothing is missed or replayed.
 */
export function setup(): void {
  const s = settings()
  inbox(s)
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'run')
    .forEach((t) => ScriptApp.deleteTrigger(t))
  ScriptApp.newTrigger('run').timeBased().everyMinutes(1).create()
  const watching = watcherConfigured()
    ? 'watching the e-ink device every minute (status shows the folders)'
    : 'not watching the e-ink device (no FOLDER_IDS, or no GITHUB_TOKEN and GITHUB_REPO, or TARGET url without WATCH_URL)'
  const paper = paperConfigured() ? `paper from ${paperRepos().join(', ')} every minute` : 'no paper from GitHub (no repo with a token: repos.json, GITHUB_REPOS or GITHUB_REPO, and GITHUB_TOKEN)'
  console.log(`freehand is set up: ${watching}; ${paper}; inbox every minute; tagged Docs every 5 minutes.`)
  run()
}

/** The trigger's job. Safe to run by hand. */
export function run(): void {
  const lock = LockService.getScriptLock()
  if (!lock.tryLock(1000)) return // a previous run is still working
  try {
    try {
      watchTablet(computerIsWatching) // first, and on its own: a failure is retried next run, and never blocks sending
    } catch (e) {
      console.log(`watcher: ${message(e)}`)
    }
    const s = settings()
    handleInbox(s)
    try {
      pullPaper({ sent: s.sent.folderId, documents: (s.documents || s.copies).folderId, copies: s.copies.folderId, proofs: s.proofs.folderId, timeZone: zoneOf(s) }) // on its own too: an artifact that fails stays for the next run
    } catch (e) {
      console.log(`paper: ${message(e)}`)
    }
    const props = PropertiesService.getScriptProperties()
    const last = Number(props.getProperty('LAST_SCAN') || 0)
    if (Date.now() - last >= SCAN_EVERY_MS) {
      scanTags(s)
      props.setProperty('LAST_SCAN', String(Date.now()))
    }
  } finally {
    lock.releaseLock()
  }
}

/** Look for tagged Docs now, without waiting for the next five-minute check. */
export function scanNow(): void {
  scanTags(settings())
}

/** Logs the settings, the watcher (never its token) and what's tagged, to check an install. */
export function status(): void {
  const s = settings()
  console.log(JSON.stringify({
    settings: s,
    inbox: inbox(s).getId(),
    watcher: watcherStatus(),
    paperFromGitHub: paperConfigured(),
    tagged: taggedDocs().map((d) => `${d.name}: ${d.description}`),
    triggers: ScriptApp.getProjectTriggers().map((t) => t.getHandlerFunction()),
  }, null, 2))
}

/** Proves the watcher's target works: a workflow run should appear in GitHub Actions, or WATCH_URL gets a POST. */
export function dispatchNow(): void {
  dispatch()
  console.log('Asked the watcher\'s target to start the reading.')
}

/** Whether `freehand watch` on a computer is handling the pages now: its file in the inbox is fresh. */
function computerIsWatching(): boolean {
  try {
    const alive = firstLive(inbox(settings()).getFilesByName(ALIVE_FILE))
    return alive !== null && handedOff(alive.getBlob().getDataAsString(), Date.now())
  } catch {
    return false // no settings or no inbox yet: nobody else is watching
  }
}

// ---------------------------------------------------------------------------------------------
// Settings and folders

/** The person's time zone: settings.json's, else the script's own. */
function zoneOf(s: Settings): string {
  return s.timeZone || Session.getScriptTimeZone()
}

function settings(): Settings {
  const id = PropertiesService.getScriptProperties().getProperty('FREEHAND_FOLDER_ID')
  if (!id) throw new Error('Set the script property FREEHAND_FOLDER_ID to your Drive "freehand" folder.')
  const file = firstLive(DriveApp.getFolderById(id).getFilesByName('settings.json'))
  if (!file) throw new Error('No settings.json in the freehand folder.')
  return JSON.parse(file.getBlob().getDataAsString()) as Settings
}

function inbox(s: Settings): GoogleAppsScript.Drive.Folder {
  if (s.inbox) return DriveApp.getFolderById(s.inbox.folderId)
  const id = PropertiesService.getScriptProperties().getProperty('FREEHAND_FOLDER_ID') || ''
  const parent = DriveApp.getFolderById(id)
  return firstLive(parent.getFoldersByName('inbox')) || parent.createFolder('inbox')
}

/** A folder under the e-ink device's documents folder, made if missing ("study/papers"). */
function tabletFolder(s: Settings, path: string[]): GoogleAppsScript.Drive.Folder {
  let folder = DriveApp.getFolderById((s.documents || s.copies).folderId)
  for (const name of path) {
    folder = firstLive(folder.getFoldersByName(name)) || folder.createFolder(name)
  }
  return folder
}

// ---------------------------------------------------------------------------------------------
// The inbox

function handleInbox(s: Settings): void {
  const folder = inbox(s)
  const files = folder.getFiles()
  const waiting: GoogleAppsScript.Drive.File[] = []
  const answered: Record<string, boolean> = {}
  const now = Date.now()
  while (files.hasNext()) {
    const f = files.next()
    const n = f.getName()
    if (/\.done\.json$/.test(n)) {
      answered[n] = true
      if (now - f.getDateCreated().getTime() > ANSWERS_KEPT_MS) trashQuietly(f)
    } else if (/\.json$/.test(n)) {
      waiting.push(f)
    }
  }
  for (const file of waiting) {
    const name = file.getName()
    const answerName = name.replace(/\.json$/, '.done.json')
    if (answered[answerName]) { trashQuietly(file); continue }
    let answer: Record<string, unknown>
    try {
      const req = JSON.parse(file.getBlob().getDataAsString()) as Request
      answer = { ok: true, ...handle(s, req) }
    } catch (e) {
      answer = { ok: false, error: message(e) }
    }
    answer.request = name
    answer.at = new Date().toISOString()
    folder.createFile(answerName, JSON.stringify(answer, null, 2), 'application/json')
    trashQuietly(file)
    console.log(`${name}: ${answer.ok ? 'done' : `failed: ${String(answer.error)}`}`)
  }
}

function handle(s: Settings, req: Request): Record<string, unknown> {
  if (req.op === 'send') {
    const file = DriveApp.getFileById(req.docId)
    const tag = parseTag(file.getDescription())
    const mode: Mode = req.mode || tag?.mode || 'proof'
    const record = sendDoc(s, { docId: req.docId, mode, folder: req.folder ?? tag?.folder, page: req.page }, tag)
    return { record }
  }
  if (req.op === 'scan') return { sent: scanTags(s) }
  if (req.op === 'clear') return clearFiles(s, req.fileIds || [])
  if (req.op === 'paper') return { repos: paperStatus() }
  throw new Error(`unknown op: ${(req as { op?: string }).op}`)
}

/**
 * Trashes finished or unwanted proofs (PDFs and their .mark files) from the proofs folder. Only
 * files in that folder: an agent on another Google account can't trash files this script made,
 * so it asks. Anything elsewhere is refused.
 */
function clearFiles(s: Settings, ids: string[]): Record<string, unknown> {
  const cleared: string[] = [], refused: string[] = []
  for (const id of ids) {
    try {
      const f = DriveApp.getFileById(id)
      const parents = f.getParents()
      let inProofs = false
      while (parents.hasNext()) if (parents.next().getId() === s.proofs.folderId) inProofs = true
      if (!inProofs || !/\.(pdf|mark)$/i.test(f.getName())) { refused.push(`${f.getName()}: not a proof in the proofs folder`); continue }
      f.setTrashed(true)
      cleared.push(f.getName())
    } catch (e) {
      refused.push(`${id}: ${message(e)}`)
    }
  }
  return { cleared, refused }
}

// ---------------------------------------------------------------------------------------------
// Tagged Docs

interface TaggedDoc { id: string; name: string; description: string; modifiedTime: string }

function taggedDocs(): TaggedDoc[] {
  const drive = need(Drive, 'Drive')
  const out: TaggedDoc[] = []
  let pageToken: string | undefined
  do {
    // fullText covers the description too; the body may also say "freehand", so check the tag.
    const page = drive.Files.list({
      q: `mimeType = '${DOC_MIME}' and fullText contains 'freehand' and trashed = false`,
      fields: 'nextPageToken, files(id, name, description, modifiedTime)',
      pageSize: 100,
      pageToken,
    })
    for (const f of page.files || []) {
      if (f.id && f.name && f.modifiedTime && parseTag(f.description)) {
        out.push({ id: f.id, name: f.name, description: f.description || '', modifiedTime: f.modifiedTime })
      }
    }
    pageToken = page.nextPageToken || undefined
  } while (pageToken)
  return out
}

/** Sends every tagged Doc that needs it. Returns the names sent. */
function scanTags(s: Settings): string[] {
  const props = PropertiesService.getScriptProperties()
  const sent: string[] = []
  for (const doc of taggedDocs()) {
    const tag = parseTag(doc.description)
    if (!tag || tag.error) continue // an error waits for a person to edit the line
    const copyKey = `copy:${doc.id}`
    if (tag.mode === 'proof' && !tag.requested) continue
    if (tag.mode === 'copy') {
      const changed = Date.parse(doc.modifiedTime)
      if (changed <= Number(props.getProperty(copyKey) || 0)) continue // nothing new since the last copy
      if (Date.now() - changed < COPY_QUIET_MS) continue // still being edited
    }
    try {
      const record = sendDoc(s, { docId: doc.id, mode: tag.mode, folder: tag.folder }, tag)
      sent.push(record.name)
    } catch (e) {
      const file = DriveApp.getFileById(doc.id)
      file.setDescription(withTag(file.getDescription(), { ...tag, error: message(e) }))
      console.log(`${doc.name}: ${message(e)}`)
    }
    // Remember the Doc as it is now (our description edit included), so it isn't redone.
    if (tag.mode === 'copy') props.setProperty(copyKey, String(DriveApp.getFileById(doc.id).getLastUpdated().getTime()))
  }
  return sent
}

// ---------------------------------------------------------------------------------------------
// Sending one Doc

function sendDoc(s: Settings, req: Required<Pick<SendRequest, 'docId' | 'mode'>> & SendRequest, tag: Tag | null): SentRecord {
  const src = DriveApp.getFileById(req.docId)
  const title = src.getName()
  const date = Utilities.formatDate(new Date(), zoneOf(s), 'yyyy-MM-dd')
  const sentFolder = DriveApp.getFolderById(s.sent.folderId)
  const round = nextRound(title, req.mode, baseNames(sentFolder))
  const name = recordName(title, req.mode, round, date)
  const revision = need(Docs, 'Docs').Documents.get(req.docId).revisionId || ''
  const version = `rev ${revision.slice(0, 10)}`
  const source = { label: `Google Doc: ${title}`, kind: 'google-doc' as const, id: req.docId, revision }
  const label = footerLabel({ source: source.label, mode: req.mode, round, date, version })
  const markdown = exportMarkdown(req.docId)
  // The page: the person's default, then the tag's (when it was written for this mode), then this request's.
  const asked = req.page ?? (tag && tag.mode === req.mode ? tag.page : undefined)
  const page = resolvePage([s.page, asked].map((words) => readPage(words, s.presets)))
  checkPage(req.mode, page)

  const work = src.makeCopy(`${name} (being made)`, sentFolder)
  try {
    const doc = DocumentApp.openById(work.getId())
    const images = layOut(doc, label, req.mode, source.label, pageLayout(page))
    doc.saveAndClose()

    const pdf = work.getAs('application/pdf').setName(pdfName(title, req.mode, round, date))
    const bytes = pdf.getBytes()
    const pages = countPdfPages(Utilities.newBlob(bytes).getDataAsString('ISO-8859-1'))
    const target = req.mode === 'proof'
      ? DriveApp.getFolderById(s.proofs.folderId)
      : req.folder ? tabletFolder(s, folderPath(req.folder)) : DriveApp.getFolderById(s.copies.folderId)
    const pdfId = req.mode === 'copy' ? writeInPlace(target, pdf) : target.createFile(pdf).getId()

    const record = buildRecord({
      title, mode: req.mode, round, date, sentAt: new Date().toISOString(), source, version, pages,
      images, sha256: hex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes)),
      madeBy: 'freehand-script', pdfId, page,
    })
    sentFolder.createFile(`${name}.json`, JSON.stringify(record, null, 2) + '\n', 'application/json')
    sentFolder.createFile(`${name}.md`, snapshot(markdown, images), 'text/markdown')

    const base: Tag = tag || { mode: req.mode, requested: false }
    const next: Tag = req.mode === 'proof'
      ? { mode: 'proof', requested: false, round, sent: date, folder: base.folder, page: asked }
      : { mode: 'copy', requested: false, folder: req.folder || base.folder, page: asked, updated: date }
    src.setDescription(withTag(src.getDescription(), next))
    console.log(`sent ${record.pdf} (${pages ?? '?'} pages)`)
    return record
  } finally {
    work.setTrashed(true)
  }
}

/**
 * Lays the working copy out for the e-ink device and returns its images' tags, in order. A tag is an
 * image's alt title (google-doc-images sets them), so a note beside an image maps to its source.
 */
function layOut(doc: GoogleAppsScript.Document.Document, label: string, mode: Mode, sourceLabel: string, page: PageLayout): (string | null)[] {
  const body = doc.getBody()
  const tags = body.getImages().map((img) => img.getAltTitle() || null)
  const pt = POINTS_PER_INCH
  body.setPageWidth(page.width * pt).setPageHeight(page.height * pt)
    .setMarginTop(page.margin.top * pt).setMarginBottom(page.margin.bottom * pt)
    .setMarginLeft(page.margin.left * pt).setMarginRight(page.margin.right * pt)

  const width = Math.floor(textWidthPt(page))
  for (const img of body.getImages()) {
    const w = img.getWidth()
    if (w > width) img.setHeight(Math.round((img.getHeight() * width) / w)).setWidth(width)
  }
  const paragraphs = body.getParagraphs()
  for (const p of paragraphs) p.setLineSpacing(page.docLineSpacing)
  if (page.room) leaveRoom(paragraphs, page.room * pt)

  const footer = doc.getFooter() || doc.addFooter()
  footer.clear()
  footer.appendParagraph(label).editAsText().setFontSize(7).setForegroundColor('#777777')

  if (mode === 'proof') {
    body.appendPageBreak()
    body.appendParagraph(DONE_PAGE.heading).setHeading(DocumentApp.ParagraphHeading.HEADING1)
    body.appendParagraph(DONE_PAGE.body)
    const box = body.appendParagraph(`☐  ${DONE_PAGE.box}`)
    box.setSpacingBefore(36).setSpacingAfter(36)
    box.editAsText().setFontSize(20).setBold(true).setFontSize(0, 0, 48)
    body.appendParagraph(DONE_PAGE.hint(sourceLabel)).editAsText().setFontSize(9).setForegroundColor('#444444')
  }
  return tags
}

/**
 * Room to write under each section: space before every heading, and after the last paragraph.
 * A heading right under its parent (a title, then the first section) gets none, and an empty
 * section still gets its room. Blank paragraphs don't count as a section's words.
 */
function leaveRoom(paragraphs: GoogleAppsScript.Document.Paragraph[], room: number): void {
  const H = DocumentApp.ParagraphHeading
  const ranks = [H.TITLE, H.SUBTITLE, H.HEADING1, H.HEADING2, H.HEADING3, H.HEADING4, H.HEADING5, H.HEADING6]
  const rank = (p: GoogleAppsScript.Document.Paragraph): number => ranks.indexOf(p.getHeading())
  let above: number | null = null // the rank of the paragraph above: -1 for plain words, null at the top
  let last: GoogleAppsScript.Document.Paragraph | null = null
  for (const p of paragraphs) {
    const r = rank(p)
    if (r < 0 && !p.getText().trim()) continue
    if (r >= 0 && above !== null && !(above >= 0 && above < r)) p.setSpacingBefore(room)
    above = r
    last = p
  }
  if (last) last.setSpacingAfter(room)
}

/** The Doc as markdown (Google's own export), for the snapshot. */
function exportMarkdown(docId: string): string {
  const res = UrlFetchApp.fetch(
    `https://www.googleapis.com/drive/v3/files/${docId}/export?mimeType=${encodeURIComponent('text/markdown')}`,
    { headers: { Authorization: `Bearer ${ScriptApp.getOAuthToken()}` }, muteHttpExceptions: true },
  )
  if (res.getResponseCode() !== 200) throw new Error(`markdown export failed: HTTP ${res.getResponseCode()}`)
  return res.getContentText('UTF-8')
}

/** A copy keeps its Drive file (and so the e-ink device keeps its marks): new pages, same file. */
function writeInPlace(folder: GoogleAppsScript.Drive.Folder, pdf: GoogleAppsScript.Base.Blob): string {
  const existing = firstLive(folder.getFilesByName(pdf.getName() || ''))
  if (!existing) return folder.createFile(pdf).getId()
  const id = existing.getId()
  need(Drive, 'Drive').Files.update({}, id, pdf)
  return id
}

// ---------------------------------------------------------------------------------------------
// Small helpers

function baseNames(folder: GoogleAppsScript.Drive.Folder): string[] {
  const names: string[] = []
  const files = folder.getFiles()
  while (files.hasNext()) {
    const n = files.next().getName()
    if (n.endsWith('.json') && !n.endsWith('.applied.json')) names.push(n.slice(0, -'.json'.length))
  }
  return names
}

function need<T>(service: T | undefined, name: string): T {
  if (!service) throw new Error(`Turn on the ${name} advanced service (Services, +, ${name} API).`)
  return service
}

function hex(bytes: number[]): string {
  return bytes.map((b) => ((b + 256) % 256).toString(16).padStart(2, '0')).join('')
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function trashQuietly(f: GoogleAppsScript.Drive.File): void {
  try { f.setTrashed(true) } catch { /* not ours to trash */ }
}
