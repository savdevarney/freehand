/**
 * The watcher's rules, shared by every watcher: the freehand script watching Drive (script/watch.ts)
 * and `freehand watch` on your computer, watching the same folders as Google Drive for desktop syncs
 * them (cli/watch.ts). Pure functions, no Node or Google APIs, so both run them unchanged.
 *
 * A watcher has three parts, and only the first and last differ between the two:
 *   notice  list the e-ink device's files changed since the last one handled
 *   decide  nextStep() below: wait until the folder has been quiet, so a sync still uploading
 *           isn't caught half-done
 *   act     start whatever reads the pages: a command on your computer, a GitHub workflow, or any
 *           URL (a hosted agent, your own service)
 */

/** A file the watcher noticed: its name and when it last changed (ISO 8601). */
export interface Change { name: string; modifiedTime: string }

/** What a watcher should do on this check. */
export type WatchStep =
  /** First check ever: start watching from now, so an old backlog isn't replayed. */
  | { kind: 'start'; lastSeen: string }
  /** Nothing new since the last change handled. */
  | { kind: 'none' }
  /** Something changed, but the newest change is too recent: check again later. */
  | { kind: 'wait'; changed: Change[]; quietLeftMs: number }
  /** Act now; once the action is accepted, remember `newest` as the last change handled. */
  | { kind: 'run'; changed: Change[]; newest: string }

/** A page or a mark from the e-ink device: a Supernote notebook or the marks on a PDF. */
export function wantedFile(name: string, exclude: readonly string[]): boolean {
  const n = name.toLowerCase()
  return (n.endsWith('.note') || n.endsWith('.mark')) && !n.includes('_conflict_') && !exclude.includes(n)
}

/**
 * The decision, from what changed and when. `changes` may include files from before `lastSeen`
 * (a local folder lists everything); only later ones count.
 */
export function nextStep(lastSeen: string | null, changes: readonly Change[], now: number, quietMs: number): WatchStep {
  if (!lastSeen) return { kind: 'start', lastSeen: new Date(now).toISOString() }
  const since = Date.parse(lastSeen)
  const changed = changes.filter((c) => Date.parse(c.modifiedTime) > since)
  if (!changed.length) return { kind: 'none' }
  const newest = changed.map((c) => c.modifiedTime).reduce((a, b) => (Date.parse(a) >= Date.parse(b) ? a : b))
  const quietFor = now - Date.parse(newest)
  if (quietFor < quietMs) return { kind: 'wait', changed, quietLeftMs: quietMs - quietFor }
  return { kind: 'run', changed, newest }
}

/**
 * The handoff between two watchers. A watcher on your computer writes a small "still here" file
 * (ALIVE_FILE, `{"at": "<ISO time>"}`) into the inbox folder every few minutes. While it is fresh,
 * the freehand script lets the computer do the work; once it goes stale (the laptop is asleep or
 * off), the script takes over again.
 */
export const ALIVE_FILE = 'freehand-watcher.json'
/** How often the computer's watcher rewrites ALIVE_FILE: rarely, so Drive isn't kept busy syncing it. */
export const ALIVE_EVERY_MS = 2 * 60 * 1000
/** How long ALIVE_FILE counts as fresh: a few missed writes, plus Drive's sync lag. */
export const ALIVE_FOR_MS = 10 * 60 * 1000

/** Whether another watcher, on a computer, is handling the pages now. */
export function handedOff(alive: string | null, now: number, aliveForMs = ALIVE_FOR_MS): boolean {
  if (!alive) return false
  let at: unknown
  try { at = (JSON.parse(alive) as { at?: unknown }).at } catch { return false }
  if (typeof at !== 'string' || Number.isNaN(Date.parse(at))) return false
  const age = now - Date.parse(at)
  return age >= -60_000 && age < aliveForMs // a minute of clock difference is fine; a date far ahead is not trusted
}

/** The message an action carries: which files changed, in words a person or an agent can read. */
export function changedText(changed: readonly Change[]): string {
  const names = changed.map((c) => c.name)
  return `${names.length} file(s) changed on the e-ink device: ${names.join(', ')}`
}
