#!/usr/bin/env node
/**
 * Download the notebooks that changed in Google Drive since the last time, ready for read-pages.ts.
 *
 *   node skills/read/fetch-notebooks.ts --folder <Drive folder id> --state <dir> --out <dir> [--all] [--exclude a.note,b.note]
 *
 * Lists the `.note` files in the notebooks folder (for a Supernote, `Supernote/Note`), compares each
 * one's Drive modified time with the one recorded in `<state>/_drive.json`, and downloads only the
 * ones that changed into `--out`. It prints each downloaded path, one per line, records the new
 * times (and forgets notebooks that are no longer in the folder), and, in GitHub Actions, writes `changed=true` or `changed=false` to the step's output so later
 * steps can be skipped. `--all` downloads every notebook again. Conflict copies the e-ink device makes
 * (`_CONFLICT_` in the name) are skipped.
 *
 * Credentials, read-only: a Google service account that the notebooks folder is shared with (as a
 * Viewer). In GitHub Actions, sign it in without a key through Workload Identity Federation
 * (google-github-actions/auth), or put a key's JSON in GOOGLE_SERVICE_ACCOUNT_JSON. Locally,
 * `gcloud auth application-default login` works too.
 */
import { appendFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { GoogleAuth } from 'google-auth-library'
import { stateJson } from '../../src/ink/pages.ts'

const SCOPES = ['https://www.googleapis.com/auth/drive.readonly']
const API = 'https://www.googleapis.com/drive/v3/files'

export interface DriveFile { id: string; name: string; modifiedTime: string; size?: string }
/** The two things this needs from Drive, so a test can stand in for it. */
export interface Drive {
  list(folder: string): Promise<DriveFile[]>
  download(file: DriveFile, path: string): Promise<void>
}
export interface Options { folder: string; state: string; out: string; all: boolean; exclude: string }
type Known = Record<string, { name: string; modifiedTime: string }>

/** Drive, signed in as the service account, or as whoever `gcloud` or the workflow signed in. */
export function googleDrive(): Drive {
  const key = process.env.GOOGLE_SERVICE_ACCOUNT_JSON
  const auth = new GoogleAuth({ scopes: SCOPES, ...(key ? { credentials: JSON.parse(key) } : {}) })
  const get = async (url: string): Promise<Response> => {
    const response = await fetch(url, { headers: await auth.getRequestHeaders(url) })
    if (!response.ok) throw new Error(`Google Drive answered ${response.status}: ${(await response.text()).slice(0, 300)}`)
    return response
  }
  return {
    async list(folder) {
      const files: DriveFile[] = []
      let token: string | undefined
      do {
        const query = new URLSearchParams({
          q: `'${folder.replace(/[\\']/g, '\\$&')}' in parents and trashed = false`,
          fields: 'nextPageToken, files(id, name, modifiedTime, size)',
          pageSize: '200', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true', ...(token ? { pageToken: token } : {}),
        })
        const page = await (await get(`${API}?${query}`)).json() as { files?: DriveFile[]; nextPageToken?: string }
        files.push(...page.files ?? [])
        token = page.nextPageToken
      } while (token)
      return files
    },
    async download(file, path) {
      const response = await get(`${API}/${encodeURIComponent(file.id)}?alt=media&supportsAllDrives=true`)
      if (!response.body) throw new Error(`Google Drive sent nothing for ${file.name}`)
      await pipeline(Readable.fromWeb(response.body as never), createWriteStream(path))
    },
  }
}

/** Downloads what changed, and returns the paths it wrote. */
export async function fetchNotebooks(o: Options, drive: Drive, log: (line: string) => void = console.error): Promise<string[]> {
  const excluded = new Set(o.exclude.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean))
  const record = join(o.state, '_drive.json')
  const known: Known = existsSync(record) ? JSON.parse(readFileSync(record, 'utf8')) as Known : {}
  const listing = await drive.list(o.folder)
  const todo = listing.filter((f) =>
    f.name.endsWith('.note') && !f.name.includes('_CONFLICT_') && !excluded.has(f.name.toLowerCase())
    && !/[/\\]/.test(f.name) // a name is never a path: nothing is written outside --out
    && (o.all || known[f.id]?.modifiedTime !== f.modifiedTime))
  // The record is also the list of notebooks that exist, which is how read-pages.ts tells a renamed
  // notebook from a copy: forget the ones that are gone, and keep each one's name current.
  const names = new Map(listing.map((f) => [f.id, f.name]))
  let tidied = false
  // An empty listing is more likely a folder that can't be seen just now than one with every notebook deleted: forget nothing.
  for (const id of listing.length ? Object.keys(known) : []) {
    const name = names.get(id)
    if (name === undefined) { delete known[id]; tidied = true }
    else if (known[id].name !== name) { known[id].name = name; tidied = true }
  }
  const save = (): void => {
    mkdirSync(o.state, { recursive: true })
    const sorted = Object.fromEntries(Object.keys(known).sort().map((id) => [id, { modifiedTime: known[id].modifiedTime, name: known[id].name }]))
    writeFileSync(record, stateJson(sorted))
  }
  const output = process.env.GITHUB_OUTPUT
  if (output) appendFileSync(output, `changed=${todo.length ? 'true' : 'false'}\n`)
  if (!todo.length) {
    if (tidied) save()
    log('nothing changed in Drive')
    return []
  }
  mkdirSync(o.out, { recursive: true })
  const paths: string[] = []
  for (const file of todo) {
    log(`downloading ${file.name} (${(Number(file.size ?? 0) / 1e6).toFixed(1)} MB)`)
    const path = join(o.out, file.name)
    await drive.download(file, path)
    console.log(path)
    paths.push(path)
    known[file.id] = { name: file.name, modifiedTime: file.modifiedTime }
  }
  save()
  return paths
}

/** This file's own opening comment, as its usage. */
function usage(): string {
  const source = readFileSync(fileURLToPath(import.meta.url), 'utf8')
  return (/\/\*\*\n([\s\S]*?)\n \*\//.exec(source)?.[1] ?? '').replace(/^ \* ?/gm, '')
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const argv = process.argv.slice(2)
  if (argv.includes('-h') || argv.includes('--help')) {
    console.log(usage())
    process.exit(0)
  }
  let o: Options
  try {
    const { values } = parseArgs({ args: argv, options: { folder: { type: 'string' }, state: { type: 'string' }, out: { type: 'string' }, all: { type: 'boolean', default: false }, exclude: { type: 'string', default: '' } } })
    const missing = (['folder', 'state', 'out'] as const).filter((k) => values[k] === undefined)
    if (missing.length) throw new Error(`the following arguments are required: ${missing.map((k) => `--${k}`).join(', ')}`)
    o = values as Options
  } catch (e) {
    console.error(`usage: fetch-notebooks.ts --folder <Drive folder id> --state <dir> --out <dir> [--all] [--exclude a.note,b.note]\nfetch-notebooks.ts: error: ${(e as Error).message}`)
    process.exit(2)
  }
  try {
    await fetchNotebooks(o, googleDrive())
  } catch (e) {
    console.error((e as Error).message)
    process.exit(1)
  }
}
