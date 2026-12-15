/**
 * Paper from git: place the PDFs a repo's "Send to paper" workflow rendered from markdown.
 *
 * The workflow can't write to your Drive (it has no Google account, and needs none); this script
 * can, because it runs as you. So it pulls: every minute it lists the repo's workflow artifacts
 * named `paper-*`, oldest first, downloads each one (a zip of PDFs plus `paper-batch.json`, which
 * says where each PDF goes), places every PDF, writes a record into freehand/sent, and deletes the
 * artifact. Deleting is the acknowledgement: an artifact still there was not placed, and is tried
 * again next minute. The workflow fails (and GitHub emails you) if one waits for over a day.
 *
 * Placing follows src/place.ts, the rules `freehand paper --place` shares on disk: a reading copy goes
 * over its old file (same Drive file, so the e-ink device keeps the marks beside it), keeping a marked
 * one in freehand/kept/<name>/<time>/ first; a proof is always a new file. This file only says how
 * Drive does each step (driveStore). Each PDF's record and snapshot go into freehand/sent, so
 * freehand-apply can read its marks.
 *
 * It pulls from every repo in freehand/repos.json (and GITHUB_REPOS, and the watcher's GITHUB_REPO),
 * each with its owner's fine-grained token (GITHUB_TOKEN_<OWNER>, else GITHUB_TOKEN) that has Actions
 * read and write on it (read lists and downloads artifacts, write deletes them). Without a repo and a
 * token it does nothing. Progress through an artifact is kept in a
 * script property, so a run that times out halfway never sends a proof twice.
 *
 * Only an artifact made by the repo's own code is placed (fromOwnRepo): a pull request from a fork
 * can upload one with the same name, and that one is left where it is.
 */

import { newestRecordLike, parseRecordName } from '../src/core.ts'
import { supernoteFacts } from '../src/devices/supernote/files.ts'
import { placeEntry as place, type Batch, type PaperEntry, type Placed, type Store } from '../src/place.ts'

interface Artifact { id: number; name: string; created_at: string; expired: boolean; workflow_run?: { repository_id?: number; head_repository_id?: number } }

/** The person's folders, from settings.json: where a PDF goes when its entry has no folder ID. */
export interface PaperFolders { sent: string; documents: string; copies: string; proofs: string; timeZone?: string }

/** Leave time for the rest of the run: Apps Script stops a run at six minutes. */
const BUDGET_MS = 4 * 60 * 1000
const API = 'https://api.github.com'

function props(): GoogleAppsScript.Properties.Properties {
  return PropertiesService.getScriptProperties()
}

/**
 * The repos to pull paper from: freehand/repos.json in Drive ({"repos": ["owner/name", ...]}, a file
 * an AI can keep up to date), then the GITHUB_REPOS script property (comma-separated), then the
 * watcher's GITHUB_REPO.
 */
export function paperRepos(): string[] {
  const found = new Set<string>()
  const add = (r: unknown): void => {
    const t = String(r ?? '').trim()
    if (/^[\w.-]+\/[\w.-]+$/.test(t)) found.add(t)
  }
  const folderId = props().getProperty('FREEHAND_FOLDER_ID')
  if (folderId) {
    try {
      const file = firstLive(DriveApp.getFolderById(folderId).getFilesByName('repos.json'))
      if (file) ((JSON.parse(file.getBlob().getDataAsString()) as { repos?: unknown[] }).repos || []).forEach(add)
    } catch (e) {
      console.log(`paper: repos.json: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  ;(props().getProperty('GITHUB_REPOS') || '').split(',').forEach(add)
  add(props().getProperty('GITHUB_REPO'))
  return [...found]
}

/**
 * The token for a repo. A fine-grained token is made for one owner, so each owner can have its own:
 * GITHUB_TOKEN_<OWNER> (upper case, other characters as _, for example GITHUB_TOKEN_MY_ORG), else GITHUB_TOKEN.
 */
export function tokenFor(repo: string): string {
  const owner = repo.split('/')[0].toUpperCase().replace(/[^A-Z0-9]/g, '_')
  return (props().getProperty(`GITHUB_TOKEN_${owner}`) || props().getProperty('GITHUB_TOKEN') || '').trim()
}

export function paperConfigured(): boolean {
  return paperRepos().some((r) => Boolean(tokenFor(r)))
}

function github(repo: string, path: string, method: GoogleAppsScript.URL_Fetch.HttpMethod = 'get', redirects = true): GoogleAppsScript.URL_Fetch.HTTPResponse {
  return UrlFetchApp.fetch(`${API}/repos/${repo}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${tokenFor(repo)}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    followRedirects: redirects,
    muteHttpExceptions: true,
  })
}

/**
 * Only the artifacts Send to paper makes: paper-<commit>-<n>, or paper-<commit>-<attempt>-<n> from
 * the workflow. A repo's other workflows may use names like paper-anything; those are never touched.
 */
export const PAPER_ARTIFACT = /^paper-[0-9a-f]{7,40}(-\d+)?-\d+$/

/**
 * Made by a run of the repo's own code, and not by a pull request from a fork. GitHub keeps what a
 * fork's pull request uploads among the repo's own artifacts, under any name the fork chooses, so
 * the name alone says nothing about who made it. An artifact that names no run is not trusted.
 */
export function fromOwnRepo(a: Artifact): boolean {
  const run = a.workflow_run
  return !!run && typeof run.repository_id === 'number' && run.repository_id === run.head_repository_id
}

function waiting(repo: string): Artifact[] {
  const res = github(repo, '/actions/artifacts?per_page=100')
  if (res.getResponseCode() !== 200) throw new Error(`listing artifacts: GitHub says ${res.getResponseCode()} (check the token can see ${repo}, with Actions read)`)
  const all = (JSON.parse(res.getContentText()) as { artifacts: Artifact[] }).artifacts || []
  const ours = all.filter((a) => PAPER_ARTIFACT.test(a.name) && !a.expired)
  for (const a of ours.filter((x) => !fromOwnRepo(x))) console.log(`paper: left ${a.name} alone (${repo}): a pull request from a fork made it, not the repo itself`)
  return ours.filter(fromOwnRepo)
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.name.localeCompare(b.name))
}

/** The artifact's zip. GitHub answers with a redirect to storage that must not get the token. */
function download(repo: string, a: Artifact): GoogleAppsScript.Base.Blob[] {
  const res = github(repo, `/actions/artifacts/${a.id}/zip`, 'get', false)
  if (res.getResponseCode() !== 302) throw new Error(`downloading ${a.name}: GitHub says ${res.getResponseCode()}`)
  const headers = res.getAllHeaders() as Record<string, string>
  const location = headers.Location || headers.location
  const zip = UrlFetchApp.fetch(location, { muteHttpExceptions: true })
  if (zip.getResponseCode() !== 200) throw new Error(`downloading ${a.name}: storage says ${zip.getResponseCode()}`)
  return Utilities.unzip(zip.getBlob().setContentType('application/zip'))
}

/**
 * One pass over every repo. Within a repo, place every waiting batch oldest first and stop at the
 * first failure (a later batch may hold a newer version of the same copy, so order matters); a
 * failure in one repo never holds back the others. Returns what was placed.
 */
export function pullPaper(folders: PaperFolders, started = Date.now()): string[] {
  const placed: string[] = []
  for (const repo of paperRepos()) {
    if (!tokenFor(repo)) continue
    if (Date.now() - started > BUDGET_MS) break
    try {
      pullRepo(repo, folders, started, placed)
    } catch (e) {
      console.log(`paper: ${e instanceof Error ? e.message : String(e)} (${repo})`)
    }
  }
  return placed
}

function pullRepo(repo: string, folders: PaperFolders, started: number, placed: string[]): void {
  for (const a of waiting(repo)) {
    if (Date.now() - started > BUDGET_MS) return
    const key = `PAPER_${a.id}`
    const done = JSON.parse(props().getProperty(key) || '[]') as string[]
    const files: Record<string, GoogleAppsScript.Base.Blob> = {}
    for (const b of download(repo, a)) files[(b.getName() || '').split('/').pop() || ''] = b
    if (!files['paper-batch.json']) throw new Error(`${a.name} has no paper-batch.json`)
    const batch = JSON.parse(files['paper-batch.json'].getDataAsString()) as Batch
    const record: Record<string, unknown>[] = []
    for (const e of batch.entries) {
      if (done.includes(e.file)) continue
      if (Date.now() - started > BUDGET_MS) return // the rest next minute
      const pdf = files[e.file]
      if (!pdf) throw new Error(`${a.name}: ${e.file} is missing`)
      const result = placeEntry(e, pdf.setName(e.name).setContentType('application/pdf'), folders)
      // Nothing is filed for what was left as it is: its record is the one already there.
      if (!result.unchanged && e.record && e.snapshot && e.record_name) fileRecord(e, files, folders.sent, String(result.fileId), !!result.already)
      done.push(e.file)
      props().setProperty(key, JSON.stringify(done))
      record.push({ source: e.source, mode: e.mode, path: e.path, commit: e.commit, ...result })
      placed.push(e.path)
    }
    const date = Utilities.formatDate(new Date(), folders.timeZone || Session.getScriptTimeZone(), 'yyyy-MM-dd')
    DriveApp.getFolderById(folders.sent).createFile(`${repo.split('/')[1]} ${a.name} (placed ${date}).json`,
      JSON.stringify({ repo, artifact: a.name, commit: batch.commit, placed: new Date().toISOString(), entries: record }, null, 2) + '\n', 'application/json')
    const del = github(repo, `/actions/artifacts/${a.id}`, 'delete')
    if (del.getResponseCode() !== 204 && del.getResponseCode() !== 404) {
      throw new Error(`placed ${a.name} but GitHub would not delete it (${del.getResponseCode()}): the token needs Actions read and write`)
    }
    props().deleteProperty(key)
    console.log(`paper: placed ${a.name} from ${repo} (${record.length} PDFs)`)
  }
}

/**
 * For the inbox's {"op": "paper"}: every repo, whether it has a token, and whether that token can
 * list its artifacts. Never the token itself. An AI adding a repo asks this to check its work.
 */
export function paperStatus(): Record<string, unknown>[] {
  return paperRepos().map((repo) => {
    const owner = repo.split('/')[0]
    if (!tokenFor(repo)) return { repo, ok: false, token: false, error: `no token for ${owner}: set GITHUB_TOKEN_${owner.toUpperCase().replace(/[^A-Z0-9]/g, '_')}` }
    try {
      return { repo, ok: true, token: true, waiting: waiting(repo).length }
    } catch (e) {
      return { repo, ok: false, token: true, error: e instanceof Error ? e.message : String(e) }
    }
  })
}

type Blob = GoogleAppsScript.Base.Blob
type DriveFolder = GoogleAppsScript.Drive.Folder
type DriveFile = GoogleAppsScript.Drive.File

/** Drive, as src/place.ts's Store: folders by ID, files by name. */
function driveStore(): Store<DriveFolder, DriveFile, Blob> {
  return {
    folder: (id) => DriveApp.getFolderById(id),
    child: (folder, name) => firstLive(folder.getFoldersByName(name)) || folder.createFolder(name),
    file: (folder, name) => firstLive(folder.getFilesByName(name)),
    idOf: (file) => file.getId(),
    create: (folder, name, pdf) => folder.createFile(pdf.setName(name)).getId(),
    replace: (file, pdf) => {
      if (!Drive) throw new Error('Turn on the Drive advanced service (Services, +, Drive API).')
      Drive.Files.update({}, file.getId(), pdf) // new pages, same file: the e-ink device keeps the .mark beside it
      return file.getId()
    },
    copy: (file, to, name) => { file.makeCopy(name, to) },
  }
}

/** Put one PDF where its entry says. */
export function placeEntry(e: PaperEntry, pdf: Blob, folders: PaperFolders): Placed {
  const store = driveStore()
  // The freehand folder is looked up only when a marked copy is kept (made on first use), not for
  // every placement.
  const kept = { get id(): string { return store.child(DriveApp.getFolderById(props().getProperty('FREEHAND_FOLDER_ID') || ''), 'kept').getId() } }
  const stamp = Utilities.formatDate(new Date(), folders.timeZone || Session.getScriptTimeZone(), "yyyy-MM-dd'T'HHmmss")
  const roots = { documents: folders.documents, copies: folders.copies, proofs: folders.proofs, get kept(): string { return kept.id } }
  const placed = place(store, e, pdf, roots, stamp, () => (e.record_name ? lastFingerprint(folders.sent, e.record_name) : null),
    (id) => (e.record_name ? placedByUs(folders.sent, e.record_name, id) : false), supernoteFacts.marksFor) // the script places for a Supernote
  return placed.kept ? { ...placed, kept: `freehand/${placed.kept}` } : placed
}

/**
 * The record and snapshot freehand-apply reads to map marks back to words, filed in freehand/sent
 * as a send from a session would be, with the placed PDF's ID added.
 */
function fileRecord(e: PaperEntry, files: Record<string, GoogleAppsScript.Base.Blob>, sentId: string, pdfId: string, already = false): void {
  const rec = files[e.record!]
  const snap = files[e.snapshot!]
  if (!rec || !snap) throw new Error(`${e.file}: its record or snapshot is missing`)
  if (e.record_name!.includes('/')) throw new Error(`not a record name: ${e.record_name}`)
  const sent = DriveApp.getFolderById(sentId)
  // A proof that was already there has its record too, unless the run that sent it stopped in between.
  if (already && firstLive(sent.getFilesByName(`${e.record_name}.json`))) return
  const record = { ...(JSON.parse(rec.getDataAsString()) as Record<string, unknown>), pdf_id: pdfId, ...(e.fingerprint ? { fingerprint: e.fingerprint } : {}) }
  sent.createFile(`${e.record_name}.json`, JSON.stringify(record, null, 2) + '\n', 'application/json')
  sent.createFile(`${e.record_name}.md`, snap.getDataAsString(), 'text/markdown')
}

/**
 * Whether a record of this title says Freehand placed the Drive file with this ID: only such a file
 * is ever replaced. A PDF of the same name that no record names is the person's own.
 */
function placedByUs(sentId: string, recordName: string, fileId: string): boolean {
  const want = parseRecordName(recordName)
  if (!want) return false
  const found = DriveApp.getFolderById(sentId).searchFiles(`title contains '${want.title.replace(/[\\']/g, '\\$&')}' and trashed = false`)
  while (found.hasNext()) {
    const f = found.next()
    if (!f.getName().endsWith('.json')) continue
    try {
      if ((JSON.parse(f.getBlob().getDataAsString()) as { pdf_id?: unknown }).pdf_id === fileId) return true
    } catch { /* a record that can't be read says nothing */ }
  }
  return false
}

/**
 * The fingerprint the newest record of this title and mode was filed with (src/place.ts says what
 * it is for), or null. Asked only for a copy that is already on the device and a proof that isn't,
 * so most sends cost one search. A search that finds nothing only means the PDF is written as before.
 */
function lastFingerprint(sentId: string, recordName: string): string | null {
  const want = parseRecordName(recordName)
  if (!want) return null
  const byName: Record<string, GoogleAppsScript.Drive.File> = {}
  const found = DriveApp.getFolderById(sentId).searchFiles(`title contains '${want.title.replace(/[\\']/g, '\\$&')}' and trashed = false`)
  while (found.hasNext()) {
    const f = found.next()
    const name = f.getName()
    if (name.endsWith('.json')) byName[name.slice(0, -5)] = f
  }
  const newest = newestRecordLike(recordName, Object.keys(byName))
  if (!newest) return null
  try {
    const fp = (JSON.parse(byName[newest].getBlob().getDataAsString()) as { fingerprint?: unknown }).fingerprint
    return typeof fp === 'string' ? fp : null
  } catch {
    return null
  }
}

/**
 * The first file or folder not in the trash. DriveApp's by-name lookups include trashed ones, so a
 * proof someone deleted would otherwise count as "already there" and never be sent again.
 */
export function firstLive<T extends { isTrashed(): boolean }>(it: { hasNext(): boolean; next(): T }): T | null {
  while (it.hasNext()) {
    const x = it.next()
    if (!x.isTrashed()) return x
  }
  return null
}
