/**
 * The watcher: notice new pages and marks from the e-ink device, and hand them to your AI.
 *
 * Each run asks Drive which files in the watched folders changed since the last time. When
 * something changed and Drive has been quiet for a few minutes (so a sync still uploading isn't
 * caught half-done), it starts the GitHub workflow that scans the pages, once, and remembers what
 * it saw. It reads file names and modification times only, never contents, and the GitHub token
 * only needs permission to run workflows. Optional: without its settings, it does nothing.
 *
 * Its settings are script properties:
 *   GITHUB_TOKEN   fine-grained token: this repository only, Actions: read and write
 *   GITHUB_REPO    owner/name, for example "me/memory"
 *   FOLDER_IDS     comma-separated Drive folder IDs to watch (notebooks, books)
 *   WORKFLOW       optional: the workflow file (default supernote.yml)
 *   REF            optional: the branch to run it on (default main)
 *   QUIET_MINUTES  optional: wait this long after the newest change (default 3)
 *   EXCLUDE        optional: file names to ignore (none; for example private.note,journal.note)
 *   LAST_SEEN      managed: the newest change already handled
 */

const DEFAULTS: Record<string, string> = {
  WORKFLOW: 'supernote.yml',
  REF: 'main',
  QUIET_MINUTES: '3',
  EXCLUDE: '',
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

/** Whether the watcher has what it needs. Without it, the script only sends Docs. */
export function watcherConfigured(): boolean {
  return Boolean(props().getProperty('GITHUB_TOKEN') && props().getProperty('GITHUB_REPO') && list('FOLDER_IDS').length)
}

/** A page or a mark from the e-ink device: a Supernote notebook or the marks on a PDF. */
export function wantedFile(name: string, exclude: readonly string[]): boolean {
  const n = name.toLowerCase()
  return (n.endsWith('.note') || n.endsWith('.mark')) && !n.includes('_conflict_') && !exclude.includes(n)
}

interface Changed { name: string; modifiedTime: string }

/** One check: start the workflow if pages changed and Drive has gone quiet. */
export function watchTablet(): void {
  if (!watcherConfigured()) return
  const last = props().getProperty('LAST_SEEN')
  if (!last) {
    props().setProperty('LAST_SEEN', new Date().toISOString())
    console.log('watcher: first check, watching from now.')
    return
  }
  const changed = changedFiles(last)
  if (!changed.length) return
  const newest = changed.map((f) => f.modifiedTime).reduce((a, b) => (new Date(a) > new Date(b) ? a : b))
  const quietMs = Number(setting('QUIET_MINUTES')) * 60000
  if (Date.now() - new Date(newest).getTime() < quietMs) {
    console.log(`watcher: ${changed.length} file(s) changed; waiting for Drive to be quiet for ${setting('QUIET_MINUTES')} minutes.`)
    return
  }
  dispatch()
  props().setProperty('LAST_SEEN', newest) // only after GitHub accepted it, so a failure is retried
  console.log(`watcher: started the workflow for ${changed.length} changed file(s): ${changed.map((f) => f.name).join(', ')}`)
}

function changedFiles(since: string): Changed[] {
  const drive = Drive
  if (!drive) throw new Error('Turn on the Drive advanced service.')
  const exclude = list('EXCLUDE').map((n) => n.toLowerCase())
  const found: Changed[] = []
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

/** Asks GitHub to run the workflow. Throws unless GitHub accepted it. */
export function dispatch(): void {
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

/** The watcher's settings for status(): never the token. Checks each folder can be reached. */
export function watcherStatus(): Record<string, unknown> {
  return {
    configured: watcherConfigured(),
    repo: setting('GITHUB_REPO'),
    workflow: setting('WORKFLOW'),
    ref: setting('REF'),
    folders: list('FOLDER_IDS').map((id) => {
      try { return DriveApp.getFolderById(id).getName() } catch { return `${id}: no access from this account` }
    }),
    quietMinutes: setting('QUIET_MINUTES'),
    exclude: list('EXCLUDE'),
    lastSeen: props().getProperty('LAST_SEEN'),
    tokenSet: Boolean(props().getProperty('GITHUB_TOKEN')),
  }
}
