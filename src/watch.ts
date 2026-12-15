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
import type { DeviceFacts } from './devices/facts.ts'
import { supernoteFacts } from './devices/supernote/files.ts'

/** A file the watcher noticed: its name and when it last changed (ISO 8601). */
export interface Change { name: string; modifiedTime: string }

/**
 * How much later than a newer file an older one can still arrive and be read. A device that was
 * offline syncs everything at once, but not in order: a notebook edited this morning can land after
 * one edited this afternoon has been read, with a modified time from before it.
 */
export const LATE_SYNC_MS = 48 * 60 * 60 * 1000

/**
 * The files a watcher has already dealt with, by name, with the modified time each had then: only
 * those from the last LATE_SYNC_MS before lastSeen, so it stays small. A watcher that saved none
 * yet (state from before this existed) goes by lastSeen alone until its next run.
 */
export type Seen = Record<string, string>

/** What a watcher should do on this check. */
export type WatchStep =
  /** First check ever: start watching from now, so an old backlog isn't replayed. */
  | { kind: 'start'; lastSeen: string; seen: Seen }
  /** Nothing new since the last change handled. */
  | { kind: 'none' }
  /** Something changed, but the newest change is too recent: check again later. */
  | { kind: 'wait'; changed: Change[]; quietLeftMs: number }
  /** Act now; once the action is accepted, remember `newest` as lastSeen and `seen` with it. */
  | { kind: 'run'; changed: Change[]; newest: string; seen: Seen }

/** A page or a mark from the e-ink device (a notebook or the marks on a PDF), and not one the person left out. A Supernote's unless a device says otherwise. */
export function wantedFile(name: string, exclude: readonly string[], device: Pick<DeviceFacts, 'inkFiles'> = supernoteFacts): boolean {
  return device.inkFiles(name) && !exclude.includes(name.toLowerCase())
}

/**
 * The decision, from what changed and when. `changes` should cover at least LATE_SYNC_MS before
 * `lastSeen` (lookbackFrom); a local folder lists everything, which is fine too. A file counts if it
 * changed after `lastSeen`, or if it is recent and not in `seen` with the same modified time: one
 * that synced late.
 */
export function nextStep(lastSeen: string | null, changes: readonly Change[], now: number, quietMs: number, seen?: Seen): WatchStep {
  if (!lastSeen) {
    const from = new Date(now).toISOString()
    return { kind: 'start', lastSeen: from, seen: recent({}, changes, from) } // what's there now is backlog
  }
  const since = Date.parse(lastSeen)
  const counts = (c: Change): boolean => {
    const at = Date.parse(c.modifiedTime)
    if (at > since) return true
    return seen !== undefined && at > since - LATE_SYNC_MS && seen[c.name] !== c.modifiedTime
  }
  const changed = changes.filter(counts)
  if (!changed.length) return { kind: 'none' }
  const newestChange = latest(changed.map((c) => c.modifiedTime))
  const quietFor = now - Date.parse(newestChange)
  if (quietFor < quietMs) return { kind: 'wait', changed, quietLeftMs: quietMs - quietFor }
  const newest = latest([newestChange, lastSeen]) // a late file never moves lastSeen back
  return { kind: 'run', changed, newest, seen: recent(seen ?? {}, changes, newest) }
}

/** Where a watcher should start listing from: LATE_SYNC_MS before lastSeen (or before now). */
export function lookbackFrom(lastSeen: string | null, now: number): string {
  return new Date((lastSeen ? Date.parse(lastSeen) : now) - LATE_SYNC_MS).toISOString()
}

function latest(times: readonly string[]): string {
  return times.reduce((a, b) => (Date.parse(a) >= Date.parse(b) ? a : b))
}

/** `seen` with every listed file added, keeping only the ones recent enough to sync late. */
function recent(seen: Seen, changes: readonly Change[], lastSeen: string): Seen {
  const from = Date.parse(lastSeen) - LATE_SYNC_MS
  const next: Seen = {}
  for (const [name, at] of Object.entries(seen)) if (Date.parse(at) > from) next[name] = at
  for (const c of changes) if (Date.parse(c.modifiedTime) > from) next[c.name] = c.modifiedTime
  return next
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
