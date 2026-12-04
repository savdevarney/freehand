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
 * Placing: a reading copy goes over its old file (same Drive file, so the e-ink device keeps the marks
 * beside it), found by name in its folder, or is created; before a copy with marks is rewritten,
 * the old PDF and its .mark are kept in freehand/kept/<name>/<time>/. A proof is always a new file
 * in the proofs folder: a proof is never replaced. Folders are found by the IDs paper.yml gives, or
 * else by settings.json's (the documents, copies or proofs folder), and any missing folder below one
 * is made. Each PDF's record and snapshot go into freehand/sent, so freehand-apply can read its marks.
 *
 * It uses the watcher's GitHub settings (watch.ts): GITHUB_TOKEN, a fine-grained token for that
 * one repository with Actions read and write (read lists and downloads artifacts, write deletes
 * them), and GITHUB_REPO. Without them it does nothing. Progress through an artifact is kept in a
 * script property, so a run that times out halfway never sends a proof twice.
 */

/** One PDF in a batch, as the "Send to paper" workflow writes it. */
export interface PaperEntry {
  file: string // the PDF's name inside the artifact
  source: string
  mode: 'copy' | 'proof'
  path: string // the full Drive path, from My Drive
  // The nearest folder whose ID paper.yml knows; with no ID, `setting` names which of settings.json's
  // folders it is, so a repo needs no Drive IDs at all.
  folder: { path: string; id: string; setting?: 'documents' | 'copies' | 'proofs' }
  under: string[] // folders below that one, made if missing
  name: string
  record?: string // the record's file inside the artifact, filed in freehand/sent as <record_name>.json
  snapshot?: string // the snapshot's file, filed beside it as <record_name>.md
  record_name?: string
  fingerprint?: string
  commit?: string
  pages?: number
  done_page?: number
}
interface Batch { paper: 1; artifact: string; commit: string; created: string; entries: PaperEntry[] }
interface Artifact { id: number; name: string; created_at: string; expired: boolean }

/** The person's folders, from settings.json: where a PDF goes when its entry has no folder ID. */
export interface PaperFolders { sent: string; documents: string; copies: string; proofs: string }

/** Leave time for the rest of the run: Apps Script stops a run at six minutes. */
const BUDGET_MS = 4 * 60 * 1000
const API = 'https://api.github.com'

function props(): GoogleAppsScript.Properties.Properties {
  return PropertiesService.getScriptProperties()
}

export function paperConfigured(): boolean {
  return Boolean(props().getProperty('GITHUB_TOKEN') && props().getProperty('GITHUB_REPO'))
}

function github(path: string, method: GoogleAppsScript.URL_Fetch.HttpMethod = 'get', redirects = true): GoogleAppsScript.URL_Fetch.HTTPResponse {
  const repo = (props().getProperty('GITHUB_REPO') || '').trim()
  return UrlFetchApp.fetch(`${API}/repos/${repo}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${(props().getProperty('GITHUB_TOKEN') || '').trim()}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    followRedirects: redirects,
    muteHttpExceptions: true,
  })
}

function waiting(): Artifact[] {
  const res = github('/actions/artifacts?per_page=100')
  if (res.getResponseCode() !== 200) throw new Error(`listing artifacts: GitHub says ${res.getResponseCode()} (check GITHUB_TOKEN has Actions read)`)
  const all = (JSON.parse(res.getContentText()) as { artifacts: Artifact[] }).artifacts || []
  return all.filter((a) => /^paper-/.test(a.name) && !a.expired)
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.name.localeCompare(b.name))
}

/** The artifact's zip. GitHub answers with a redirect to storage that must not get the token. */
function download(a: Artifact): GoogleAppsScript.Base.Blob[] {
  const res = github(`/actions/artifacts/${a.id}/zip`, 'get', false)
  if (res.getResponseCode() !== 302) throw new Error(`downloading ${a.name}: GitHub says ${res.getResponseCode()}`)
  const headers = res.getAllHeaders() as Record<string, string>
  const location = headers.Location || headers.location
  const zip = UrlFetchApp.fetch(location, { muteHttpExceptions: true })
  if (zip.getResponseCode() !== 200) throw new Error(`downloading ${a.name}: storage says ${zip.getResponseCode()}`)
  return Utilities.unzip(zip.getBlob().setContentType('application/zip'))
}

/**
 * One pass: place every waiting batch, oldest first, and stop at the first failure (a later batch
 * may hold a newer version of the same copy, so order matters). Returns what was placed.
 */
export function pullPaper(folders: PaperFolders, started = Date.now()): string[] {
  if (!paperConfigured()) return []
  const placed: string[] = []
  for (const a of waiting()) {
    if (Date.now() - started > BUDGET_MS) break
    const key = `PAPER_${a.id}`
    const done = JSON.parse(props().getProperty(key) || '[]') as string[]
    const files: Record<string, GoogleAppsScript.Base.Blob> = {}
    for (const b of download(a)) files[(b.getName() || '').split('/').pop() || ''] = b
    if (!files['paper-batch.json']) throw new Error(`${a.name} has no paper-batch.json`)
    const batch = JSON.parse(files['paper-batch.json'].getDataAsString()) as Batch
    const record: Record<string, unknown>[] = []
    for (const e of batch.entries) {
      if (done.includes(e.file)) continue
      if (Date.now() - started > BUDGET_MS) return placed // the rest next minute
      const pdf = files[e.file]
      if (!pdf) throw new Error(`${a.name}: ${e.file} is missing`)
      const result = placeEntry(e, pdf.setName(e.name).setContentType('application/pdf'), folders)
      if (e.record && e.snapshot && e.record_name) fileRecord(e, files, folders.sent, String(result.fileId))
      done.push(e.file)
      props().setProperty(key, JSON.stringify(done))
      record.push({ source: e.source, mode: e.mode, path: e.path, commit: e.commit, ...result })
      placed.push(e.path)
    }
    const date = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd')
    DriveApp.getFolderById(folders.sent).createFile(`${a.name} (placed ${date}).json`,
      JSON.stringify({ artifact: a.name, commit: batch.commit, placed: new Date().toISOString(), entries: record }, null, 2) + '\n', 'application/json')
    const del = github(`/actions/artifacts/${a.id}`, 'delete')
    if (del.getResponseCode() !== 204 && del.getResponseCode() !== 404) {
      throw new Error(`placed ${a.name} but GitHub would not delete it (${del.getResponseCode()}): the token needs Actions read and write`)
    }
    props().deleteProperty(key)
    console.log(`paper: placed ${a.name} (${record.length} PDFs)`)
  }
  return placed
}

/** Put one PDF where its entry says. */
export function placeEntry(e: PaperEntry, pdf: GoogleAppsScript.Base.Blob, folders: PaperFolders): Record<string, unknown> {
  if (!/\.pdf$/i.test(e.name) || e.name.includes('/')) throw new Error(`not a PDF name: ${e.name}`)
  if (e.under.some((p) => !p || p === '.' || p === '..' || p.includes('/'))) throw new Error(`not a folder path: ${e.under.join('/')}`)
  const id = e.folder.id || (e.folder.setting && folders[e.folder.setting])
  if (!id) throw new Error(`no folder for ${e.path}: the entry has no folder ID and no setting`)
  let folder = DriveApp.getFolderById(id)
  for (const name of e.under) {
    const next = folder.getFoldersByName(name)
    folder = next.hasNext() ? next.next() : folder.createFolder(name)
  }
  if (e.mode === 'proof') return { fileId: folder.createFile(pdf).getId(), created: true }
  if (e.mode !== 'copy') throw new Error(`unknown mode: ${String(e.mode)}`)
  const old = first(folder.getFilesByName(e.name))
  if (!old) return { fileId: folder.createFile(pdf).getId(), created: true }
  const kept = keepMarked(folder, old, e.name)
  if (!Drive) throw new Error('Turn on the Drive advanced service (Services, +, Drive API).')
  Drive.Files.update({}, old.getId(), pdf) // new pages, same file: the e-ink device keeps the .mark beside it
  return { fileId: old.getId(), kept }
}

/**
 * The record and snapshot freehand-apply reads to map marks back to words, filed in freehand/sent
 * as a send from a session would be, with the placed PDF's ID added.
 */
function fileRecord(e: PaperEntry, files: Record<string, GoogleAppsScript.Base.Blob>, sentId: string, pdfId: string): void {
  const rec = files[e.record!]
  const snap = files[e.snapshot!]
  if (!rec || !snap) throw new Error(`${e.file}: its record or snapshot is missing`)
  if (e.record_name!.includes('/')) throw new Error(`not a record name: ${e.record_name}`)
  const sent = DriveApp.getFolderById(sentId)
  const record = { ...(JSON.parse(rec.getDataAsString()) as Record<string, unknown>), pdf_id: pdfId }
  sent.createFile(`${e.record_name}.json`, JSON.stringify(record, null, 2) + '\n', 'application/json')
  sent.createFile(`${e.record_name}.md`, snap.getDataAsString(), 'text/markdown')
}

/** Before a marked copy is rewritten: its PDF and .mark, copied to freehand/kept/<name>/<time>/. */
function keepMarked(folder: GoogleAppsScript.Drive.Folder, pdf: GoogleAppsScript.Drive.File, name: string): string | false {
  const mark = first(folder.getFilesByName(`${name}.mark`))
  if (!mark) return false
  let dest = DriveApp.getFolderById(props().getProperty('FREEHAND_FOLDER_ID') || '')
  const base = name.replace(/\.pdf$/i, '')
  const stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd'T'HHmm")
  for (const n of ['kept', base, stamp]) {
    const next = dest.getFoldersByName(n)
    dest = next.hasNext() ? next.next() : dest.createFolder(n)
  }
  pdf.makeCopy(name, dest)
  mark.makeCopy(`${name}.mark`, dest)
  return `freehand/kept/${base}/${stamp}`
}

function first<T>(it: { hasNext(): boolean; next(): T }): T | null {
  return it.hasNext() ? it.next() : null
}
