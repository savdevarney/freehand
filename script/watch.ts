/**
 * The watcher: notice new pages and marks from the e-ink device, and hand them to your AI.
 *
 * Each run asks Drive which files in the watched folders changed since the last time. When
 * something changed and Drive has been quiet for a few minutes (so a sync still uploading isn't
 * caught half-done), it starts whatever reads the pages, once, and remembers what it saw: a GitHub
 * workflow (the default), or any URL you give it (a hosted agent, your own service). It reads file
 * names and modification times only, never contents. Optional: without its settings, it does nothing.
 * The rules it decides by are shared with `freehand watch` on a computer (src/watch.ts).
 *
 * When `freehand watch` runs on your computer with --alive set to the inbox folder, it keeps a small
 * freehand-watcher.json there. While that file is fresh, this watcher lets the computer do the work
 * and only moves LAST_SEEN on; once it goes stale (the laptop sleeps), this watcher takes over.
 *
 * Its settings are script properties:
 *   FOLDER_IDS     comma-separated Drive folder IDs to watch (notebooks, books)
 *   TARGET         optional: github (default) or url
 *   with github:
 *     GITHUB_TOKEN fine-grained token: this repository only, Actions: read and write
 *     GITHUB_REPO  owner/name, for example "me/memory"
 *     WORKFLOW     optional: the workflow file (default supernote.yml)
 *     REF          optional: the branch to run it on (default main)
 *   with url:
 *     WATCH_URL    where to POST {"text": "...", "changed": ["Ideas.note", ...]}; any 2xx answer counts
 *     WATCH_TOKEN  optional: sent as "Authorization: Bearer <token>"
 *     WATCH_HEADERS optional: more headers, as a JSON object
 *   QUIET_MINUTES  optional: wait this long after the newest change (default 3)
 *   EXCLUDE        optional: file names to ignore (none; for example private.note,journal.note)
 *   LAST_SEEN      managed: the newest change already handled
 *   SEEN           managed: the files dealt with in the last two days, so one that syncs late is
 *                  still read (src/watch.ts, LATE_SYNC_MS)
 */
import { ALIVE_FILE, changedText, lookbackFrom, nextStep, wantedFile, type Change, type Seen } from '../src/watch.ts'

export { wantedFile }

const DEFAULTS: Record<string, string> = {
  WORKFLOW: 'supernote.yml',
  REF: 'main',
  QUIET_MINUTES: '3',
  EXCLUDE: '',
  TARGET: 'github',
}

function props(): GoogleAppsScript.Properties.Properties {
  return PropertiesService.getScriptProperties()
}

function setting(name: string): string {
  const value = props().getProperty(name)
  return value && value.trim() ? value.trim() : DEFAULTS[name] || ''
}

function list(name: string): string[] {
  return setting(name).split(',').map((s) => s.trim()).filter(Boolean)
}

function target(): 'github' | 'url' {
  return setting('TARGET').toLowerCase() === 'url' ? 'url' : 'github'
}

/** Whether the watcher has what it needs. Without it, the script only sends Docs. */
export function watcherConfigured(): boolean {
  if (!list('FOLDER_IDS').length) return false
  return target() === 'url' ? Boolean(setting('WATCH_URL')) : Boolean(props().getProperty('GITHUB_TOKEN') && props().getProperty('GITHUB_REPO'))
}


/**
 * One check: start the reading if pages changed and Drive has gone quiet. `computerIsWatching`
 * says whether `freehand watch` on a computer is handling them now (main.ts reads its file).
 */
export function watchTablet(computerIsWatching: () => boolean = () => false): void {
  if (!watcherConfigured()) return
  const last = props().getProperty('LAST_SEEN')
  const now = Date.now()
  const step = nextStep(last, changedFiles(lookbackFrom(last, now)), now, Number(setting('QUIET_MINUTES')) * 60000, savedSeen())
  if (step.kind === 'none') return
  if (step.kind === 'start') {
    remember(step.lastSeen, step.seen)
    console.log('watcher: first check, watching from now.')
    return
  }
  if (step.kind === 'wait') {
    console.log(`watcher: ${step.changed.length} file(s) changed; waiting for Drive to be quiet for ${setting('QUIET_MINUTES')} minutes.`)
    return
  }
  if (computerIsWatching()) {
    remember(step.newest, step.seen)
    console.log(`watcher: ${step.changed.length} changed file(s) left to the watcher on your computer (its ${ALIVE_FILE} is fresh).`)
    return
  }
  dispatch(step.changed)
  remember(step.newest, step.seen) // only after the target accepted it, so a failure is retried
  console.log(`watcher: started the reading for ${step.changed.length} changed file(s): ${step.changed.map((f) => f.name).join(', ')}`)
}

/** The files already dealt with (src/watch.ts's Seen); none saved yet reads as undefined. */
function savedSeen(): Seen | undefined {
  const saved = props().getProperty('SEEN')
  if (!saved) return undefined
  try { return JSON.parse(saved) as Seen } catch { return undefined }
}

function remember(lastSeen: string, seen: Seen): void {
  props().setProperty('SEEN', JSON.stringify(seen))
  props().setProperty('LAST_SEEN', lastSeen)
}

function changedFiles(since: string): Change[] {
  const drive = Drive
  if (!drive) throw new Error('Turn on the Drive advanced service.')
  const exclude = list('EXCLUDE').map((n) => n.toLowerCase())
  const found: Change[] = []
  for (const folder of list('FOLDER_IDS')) {
    let pageToken: string | undefined
    do {
      const page = drive.Files.list({
        q: `'${folder}' in parents and trashed = false and modifiedTime > '${since}'`,
        fields: 'nextPageToken, files(name, modifiedTime)',
        pageSize: 100,
        pageToken,
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
      })
      for (const f of page.files || []) {
        if (f.name && f.modifiedTime && wantedFile(f.name, exclude)) found.push({ name: f.name, modifiedTime: f.modifiedTime })
      }
      pageToken = page.nextPageToken || undefined
    } while (pageToken)
  }
  return found
}

/** Starts the reading: the GitHub workflow, or a POST to WATCH_URL. Throws unless it was accepted. */
export function dispatch(changed: readonly Change[] = []): void {
  if (target() === 'url') return post(changed)
  const repo = setting('GITHUB_REPO')
  const missing = ['GITHUB_TOKEN', 'GITHUB_REPO'].filter((k) => !setting(k))
  if (missing.length) throw new Error(`Set the script property ${missing.join(' and ')} first (Project Settings, Script properties).`)
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(`GITHUB_REPO should be owner/name, like me/memory, not "${repo}".`)
  const url = `https://api.github.com/repos/${repo}/actions/workflows/${encodeURIComponent(setting('WORKFLOW'))}/dispatches`
  const res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: {
      Authorization: `Bearer ${props().getProperty('GITHUB_TOKEN')}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    payload: JSON.stringify({ ref: setting('REF') }),
    muteHttpExceptions: true,
  })
  const code = res.getResponseCode()
  if (code === 404) {
    throw new Error(`GitHub can't find the workflow ${setting('WORKFLOW')} in ${repo} with this token (404). ` +
      'Check GITHUB_REPO (owner/name), WORKFLOW, and that the token was made for that repository.')
  }
  if (code === 401) throw new Error('GitHub says the token is wrong or expired (401). Paste GITHUB_TOKEN again, whole.')
  if (code !== 204) throw new Error(`GitHub answered ${code}: ${String(res.getContentText()).slice(0, 200)}`)
}

/** POSTs what changed to WATCH_URL. Throws unless the answer is 2xx. */
function post(changed: readonly Change[]): void {
  const url = setting('WATCH_URL')
  if (!/^https:\/\//.test(url)) throw new Error(`Set the script property WATCH_URL to an https:// address first, not "${url}".`)
  let extra: Record<string, string> = {}
  if (setting('WATCH_HEADERS')) {
    try { extra = JSON.parse(setting('WATCH_HEADERS')) as Record<string, string> } catch { throw new Error('WATCH_HEADERS should be a JSON object, like {"x-api-version": "1"}.') }
  }
  const token = props().getProperty('WATCH_TOKEN')
  const res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: { ...extra, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    payload: JSON.stringify({ text: changedText(changed), changed: changed.map((c) => c.name) }),
    muteHttpExceptions: true,
  })
  const code = res.getResponseCode()
  if (code < 200 || code >= 300) throw new Error(`WATCH_URL answered ${code}: ${String(res.getContentText()).slice(0, 200)}`)
}

/** The watcher's settings for status(): never the token. Checks each folder can be reached. */
export function watcherStatus(): Record<string, unknown> {
  return {
    configured: watcherConfigured(),
    target: target(),
    url: setting('WATCH_URL').replace(/[?#].*$/, ''), // never a query string: it may hold a key
    repo: setting('GITHUB_REPO'),
    workflow: setting('WORKFLOW'),
    ref: setting('REF'),
    folders: list('FOLDER_IDS').map((id) => {
      try { return DriveApp.getFolderById(id).getName() } catch { return `${id}: no access from this account` }
    }),
    quietMinutes: setting('QUIET_MINUTES'),
    exclude: list('EXCLUDE'),
    lastSeen: props().getProperty('LAST_SEEN'),
    tokenSet: Boolean(props().getProperty(target() === 'url' ? 'WATCH_TOKEN' : 'GITHUB_TOKEN')),
  }
}
