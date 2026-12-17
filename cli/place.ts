/**
 * Placing on disk: the PDFs Send to paper renders, saved straight into the e-ink device's folders as
 * a sync app (Google Drive for desktop, say) keeps them on this computer. The sync app takes them to
 * the device. The rules are the freehand script's own (src/place.ts); only the storage differs.
 *
 * The folders come from the same freehand/settings.json the script reads: its "folder" paths (from
 * the top of the drive) are joined to where the drive is on disk. So one settings file serves both,
 * and nothing here needs a Drive ID.
 */
import { constants, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { newestRecordLike } from '../src/core.ts'
import { deviceNamed } from '../src/devices/index.ts'
import { CloudStore } from '../src/devices/remarkable/send/cloud.ts'
import { cloudFromPairing, readPairing, tokenPath } from '../src/devices/remarkable/send/token.ts'
import { RemarkableUsb, UsbStore } from '../src/devices/remarkable/send/usb.ts'
import { placeEntry, type Batch, type PaperEntry, type Placed, type Roots, type Store } from '../src/place.ts'

/** A folder on disk, as src/place.ts's Store: folders and files are paths. */
export const diskStore: Store<string, string, Buffer> = {
  folder: (path) => {
    if (!existsSync(path)) throw new Error(`no folder at ${path}`)
    return path
  },
  child: (folder, name) => { mkdirSync(join(folder, name), { recursive: true }); return join(folder, name) },
  file: (folder, name) => (existsSync(join(folder, name)) ? join(folder, name) : null),
  idOf: (file) => file,
  // 'wx': never over an existing file. A proof is always new, so one already there (marked, maybe) stays.
  create: (folder, name, pdf) => { writeFileSync(join(folder, name), pdf, { flag: 'wx' }); return join(folder, name) },
  replace: (file, pdf) => { writeFileSync(file, pdf); return file }, // same name, so the device keeps the .mark beside it
  copy: (file, to, name) => { copyFileSync(file, join(to, name), constants.COPYFILE_EXCL) }, // a kept copy is never written over
}

/**
 * The person's folders, where records go, and where the top of the drive is. For a device that is
 * sent to directly (a reMarkable), `documents`, `copies`, `proofs` and `kept` are the device's own
 * folders, from the top ("/Freehand/proofs"), and `drive` is only where Freehand keeps its records.
 */
export interface LocalFolders extends Roots { drive: string; sent: string; timeZone?: string; tablet?: string; send?: 'cloud' | 'usb' }

/**
 * An entry as the disk reads it. A Drive ID means nothing on disk, and one from a repo's paper.yml
 * must never be taken for a path on this computer (it could name any folder you can write to). So
 * a folder that paper.yml names by ID is found by its path from the top of the drive, and it has
 * to be inside the drive.
 */
export function entryOnDisk(e: PaperEntry, drive: string): PaperEntry {
  if (!e.folder.id) return e
  const top = resolve(drive)
  const at = resolve(top, e.folder.path)
  if (at !== top && !at.startsWith(top + sep)) throw new Error(`"${e.folder.path}" is not a folder inside ${top}: paper.yml's drive: paths start at the top of the drive`)
  return { ...e, folder: { ...e.folder, id: at } }
}

/**
 * An entry as the device itself reads it: a folder paper.yml names by Drive ID is found by its path
 * from the top (a reMarkable has no Drive IDs).
 */
export function entryOnTablet(e: PaperEntry): PaperEntry {
  return e.folder.id ? { ...e, folder: { ...e.folder, id: tabletPath(e.folder.path) } } : e
}

/** `~` and relative paths, made absolute. */
export function expand(path: string): string {
  return resolve(path.startsWith('~/') || path === '~' ? join(homedir(), path.slice(1)) : path)
}

/**
 * The folders from settings.json, on disk: each `folder` path joined to `drive` (where the top of
 * the drive is, for example ~/Library/CloudStorage/GoogleDrive-<account>/My Drive).
 */
/** Where the person's settings are on a synced drive. */
export function settingsFile(drive: string): string {
  return join(drive, 'freehand', 'settings.json')
}

export function localFolders(drive: string, file = settingsFile(drive)): LocalFolders {
  const s = JSON.parse(readFileSync(file, 'utf8')) as Record<string, { folder?: string } | string | number | undefined> & { timeZone?: string; remarkable?: { send?: unknown } }
  const direct = deviceNamed(typeof s.tablet === 'string' ? s.tablet : undefined).sends === 'direct'
  const at = (key: string, required = true, onDevice = false): string => {
    const v = s[key]
    const folder = typeof v === 'object' && v ? v.folder : undefined
    if (!folder) {
      if (required) throw new Error(`${file}: "${key}" has no "folder" path, so it can't be found${direct && onDevice ? ' on the device' : ' on disk'}`)
      return ''
    }
    return direct && onDevice ? tabletPath(folder) : join(drive, folder)
  }
  const sent = at('sent')
  const documents = at('documents', false, true) || at('copies', true, true)
  const send = s.remarkable?.send
  if (send !== undefined && send !== 'cloud' && send !== 'usb') throw new Error(`${file}: "remarkable.send" must be "cloud" or "usb"`)
  return { drive, documents, copies: at('copies', true, true), proofs: at('proofs', true, true), sent, kept: direct ? `${documents.replace(/\/+$/, '')}/kept` : join(dirname(sent), 'kept'),
    timeZone: s.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    ...(typeof s.tablet === 'string' ? { tablet: s.tablet } : {}), ...(send ? { send } : {}) }
}

/** A folder path from settings.json as a path on the device, from its top: "Freehand/proofs" is "/Freehand/proofs". */
export function tabletPath(folder: string): string {
  const parts = folder.split('/').filter(Boolean)
  if (parts.some((part) => part === '.' || part === '..')) throw new Error(`not a folder path: ${folder}`)
  return `/${parts.join('/')}`
}

/** The `tablet` a settings.json names, or undefined when there is no such file or it names none. Never throws: the watcher runs without a settings file. */
export function tabletIn(file: string | null | undefined): string | undefined {
  try {
    const tablet = (JSON.parse(readFileSync(file ?? '', 'utf8')) as { tablet?: unknown }).tablet
    return typeof tablet === 'string' ? tablet : undefined
  } catch {
    return undefined
  }
}

/** The time a kept copy is filed under: yyyy-MM-ddTHHmmss in the person's zone. */
export function stamp(timeZone = 'UTC', d = new Date()): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).map((x) => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day}T${p.hour}${p.minute}${p.second}`
}

/** The kept folder is made only when a marked copy needs it, as in the script. */
const lazyRoots = (folders: LocalFolders): Roots => ({ ...folders, get kept(): string { mkdirSync(folders.kept, { recursive: true }); return folders.kept } })

/**
 * Where a PDF is put: a store, and for a device that is sent to directly, the records to file once
 * the store has really written (`later`). A folder on disk writes as it goes, so it has none.
 */
interface Target { store: Store<string, string, Uint8Array>; tablet: boolean; later?: (() => void)[] }
const onDisk: Target = { store: diskStore, tablet: false }

/**
 * Places one entry's PDF from `dir`, and files its record (with where the PDF went) and snapshot in sent.
 *
 * A record and its snapshot are written once. The same words sent again (a run that stopped partway)
 * file whatever is still missing; different words under a name already filed are refused before
 * anything is placed, so marks are never read against words that weren't printed.
 */
function placeAndFile(dir: string, entry: PaperEntry, folders: LocalFolders, roots: Roots, log: (s: string) => void, target: Target = onDisk): Placed {
  const e = target.tablet ? entryOnTablet(entry) : entryOnDisk(entry, folders.drive)
  const files = e.record && e.snapshot && e.record_name ? { record: join(dir, e.record), snapshot: join(dir, e.snapshot), name: e.record_name } : null
  if (files) {
    if (/[\\/]/.test(files.name)) throw new Error(`not a record name: ${files.name}`)
    const filed = join(folders.sent, `${files.name}.md`)
    if (existsSync(filed) && !readFileSync(filed).equals(readFileSync(files.snapshot))) {
      throw new Error(`"${files.name}" was already sent with different words, and a record is written once. Send this as the next round (leave --round out, and Freehand counts it).`)
    }
  }
  const placed = placeEntry(target.store, e, readFileSync(join(dir, e.file)), roots, stamp(folders.timeZone), () => (files ? lastFingerprint(folders.sent, files.name) : null), (path) => placedByUs(folders.sent, path),
    deviceNamed(folders.tablet).marksFor)
  if (placed.unchanged) {
    log(e.mode === 'proof' ? `not sent again: ${e.source} is word for word what the last proof of it was` : `already current: ${e.path}`)
    return placed
  }
  // On a device itself nothing has been sent yet: the store holds it until flush, and a record says
  // "sent" only once it was (see placeBatchesOnTablet).
  const file = (): void => {
    fileRecord(e, files, folders, placed, log)
  }
  if (target.later) target.later.push(file)
  else file()
  return placed
}

/** Files a placed entry's record and snapshot in sent, and says what was done. */
function fileRecord(e: PaperEntry, files: { record: string; snapshot: string; name: string } | null, folders: LocalFolders, placed: Placed, log: (s: string) => void): void {
  if (files) {
    mkdirSync(folders.sent, { recursive: true })
    const snapshotAt = join(folders.sent, `${files.name}.md`)
    const recordAt = join(folders.sent, `${files.name}.json`)
    // The snapshot first: it is what the check above compares, so a stop between the two is put right by the next run.
    if (!existsSync(snapshotAt)) copyFileSync(files.snapshot, snapshotAt, constants.COPYFILE_EXCL)
    if (!existsSync(recordAt)) {
      const record = { ...(JSON.parse(readFileSync(files.record, 'utf8')) as Record<string, unknown>), pdf_path: placed.fileId, ...(e.fingerprint ? { fingerprint: e.fingerprint } : {}) }
      writeFileSync(recordAt, JSON.stringify(record, null, 2) + '\n', { flag: 'wx' })
    }
  }
  log(placed.already ? `already there: ${e.path} (sent by a run that stopped before recording it)`
    : `placed ${e.path}${placed.renamed ? ` as "${placed.renamed}", because a PDF of that name is already there that Freehand didn't place` : ''}${placed.kept ? ` (the marked copy kept in ${placed.kept})` : ''}`)
}

/** Whether a record in `sent` says Freehand placed the PDF at this path: only such a file is ever replaced. */
export function placedByUs(sent: string, path: string): boolean {
  if (!existsSync(sent)) return false
  const at = resolve(path)
  return readdirSync(sent).some((f) => {
    if (!f.endsWith('.json')) return false
    try {
      const where = (JSON.parse(readFileSync(join(sent, f), 'utf8')) as { pdf_path?: unknown }).pdf_path
      return typeof where === 'string' && resolve(where) === at
    } catch {
      return false // a record that can't be read says nothing
    }
  })
}

/**
 * The fingerprint the newest record of this title and mode was filed with (src/place.ts says what
 * it is for), or null: no such record, or one filed before records kept a fingerprint.
 */
export function lastFingerprint(sent: string, recordName: string): string | null {
  if (!existsSync(sent)) return null
  const newest = newestRecordLike(recordName, readdirSync(sent).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)))
  if (!newest) return null
  try {
    const fp = (JSON.parse(readFileSync(join(sent, `${newest}.json`), 'utf8')) as { fingerprint?: unknown }).fingerprint
    return typeof fp === 'string' ? fp : null
  } catch {
    return null // a record that can't be read says nothing about what was sent
  }
}

/** The entries of the batches Send to paper rendered into `out` (out/1/paper-batch.json, ...), each with the folder its files are in. */
function* batchEntries(out: string): Generator<{ dir: string; entry: PaperEntry }> {
  for (let n = 1; existsSync(join(out, String(n), 'paper-batch.json')); n++) {
    const dir = join(out, String(n))
    const batch = JSON.parse(readFileSync(join(dir, 'paper-batch.json'), 'utf8')) as Batch
    for (const entry of batch.entries) yield { dir, entry }
  }
}

/**
 * Places every PDF in the batches Send to paper rendered into `out` (out/1/paper-batch.json, ...),
 * and files each record and snapshot in the sent folder, as the script does after a download.
 */
export function placeBatches(out: string, folders: LocalFolders, log: (s: string) => void = console.log): { path: string; placed: Placed }[] {
  const done: { path: string; placed: Placed }[] = []
  const roots = lazyRoots(folders)
  for (const { dir, entry } of batchEntries(out)) done.push({ path: entry.path, placed: placeAndFile(dir, entry, folders, roots, log) })
  return done
}

/**
 * Places one PDF that `freehand render` made, with its record and snapshot beside it (<name>.json,
 * <name>.md): a proof in the proofs folder; a copy in the copies folder, or in `folder` under the
 * documents folder.
 */
export function placeRendered(pdf: string, recordName: string, mode: 'copy' | 'proof', folders: LocalFolders, folder: string | null = null,
  log: (s: string) => void = console.log): Placed {
  return placeAndFile(dirname(pdf), renderedEntry(pdf, recordName, mode, folders, folder), folders, lazyRoots(folders), log)
}

function renderedEntry(pdf: string, recordName: string, mode: 'copy' | 'proof', _folders: LocalFolders, folder: string | null): PaperEntry {
  const under = mode === 'copy' && folder ? folder.split('/').filter(Boolean) : []
  if (under.some((part) => part === '.' || part === '..')) throw new Error(`--folder is a path under the documents folder, not "${folder}"`)
  const setting = mode === 'proof' ? 'proofs' : folder ? 'documents' : 'copies'
  const name = basename(pdf)
  return {
    file: name, source: name, mode, name, under, folder: { path: '', id: '', setting },
    path: [setting === 'documents' ? '' : setting, ...under, name].filter(Boolean).join('/'),
    record: `${recordName}.json`, snapshot: `${recordName}.md`, record_name: recordName,
  }
}

// A device that is sent to directly ----------------------------------------------------------------

/** A reMarkable reached through its cloud or its USB web page: a store, to be flushed once it has been filled. */
export interface Tablet {
  /** How it is reached. */
  via: 'cloud' | 'usb'
  store: Store<string, string, Uint8Array>
  /** The device's folders to put things in. */
  roots: Roots
  /** Sends what the store holds. */
  flush(): Promise<void>
}

export interface TabletOptions {
  /** Where `~/.freehand/remarkable.json` is looked for: the person's home. */
  home?: string
  /** For tests: stands in for the network. */
  fetch?: typeof globalThis.fetch
  /** The USB web page's address, when it isn't the tablet's usual one. */
  usbHost?: string
}

/** Which way a reMarkable is sent to: what settings.json says, else the cloud when this computer is paired, else the cable. */
export function sendRoute(folders: Pick<LocalFolders, 'send'>, home = homedir()): 'cloud' | 'usb' {
  return folders.send ?? (readPairing(tokenPath(home)) ? 'cloud' : 'usb')
}

/**
 * Reaches the device a settings.json names, ready to place on. Says in a sentence what to do when
 * the cloud isn't paired or the tablet can't be reached; nothing is written until `flush()`.
 */
export async function openTablet(folders: LocalFolders, o: TabletOptions = {}): Promise<Tablet> {
  const home = o.home ?? homedir()
  const via = sendRoute(folders, home)
  if (via === 'cloud') {
    if (!readPairing(tokenPath(home))) {
      throw new Error('this computer is not paired with your reMarkable account, so there is no cloud to send to. Run `freehand remarkable pair` (it says where to get the one-time code), or plug the tablet in and set "remarkable": { "send": "usb" } in settings.json.')
    }
    const cloud = cloudFromPairing({ file: tokenPath(home), ...(o.fetch ? { fetch: o.fetch } : {}) })
    let store: CloudStore
    try {
      store = await CloudStore.load(cloud)
    } catch (e) {
      throw new Error(`could not reach your reMarkable cloud: ${e instanceof Error ? e.message : String(e)}. \`freehand remarkable status\` says what is set up.`)
    }
    return { via, store, roots: { ...folders }, flush: () => store.flush() }
  }
  const usb = new RemarkableUsb({ ...(o.fetch ? { fetch: o.fetch } : {}), ...(o.usbHost ? { host: o.usbHost } : {}) })
  let store: UsbStore
  try {
    store = await UsbStore.load(usb)
  } catch (e) {
    throw new Error(`could not reach the reMarkable over USB: ${e instanceof Error ? e.message : String(e)}`)
  }
  // The USB web page adds a PDF at the top level and nowhere else: every folder is the top.
  return { via, store, roots: { documents: '/', copies: '/', proofs: '/', kept: '/' }, flush: () => store.flush() }
}

/** As placeBatches, onto the device itself. The records are filed once the PDFs are really sent, and not before. */
export async function placeBatchesOnTablet(out: string, folders: LocalFolders, tablet: Tablet, log: (s: string) => void = console.log): Promise<{ path: string; placed: Placed }[]> {
  const later: (() => void)[] = []
  const target: Target = { store: tablet.store, tablet: true, later }
  const done: { path: string; placed: Placed }[] = []
  for (const { dir, entry } of batchEntries(out)) done.push({ path: entry.path, placed: placeAndFile(dir, entry, folders, tablet.roots, log, target) })
  await tablet.flush()
  for (const file of later) file()
  return done
}

/** As placeRendered, onto the device itself. */
export async function placeRenderedOnTablet(pdf: string, recordName: string, mode: 'copy' | 'proof', folders: LocalFolders, tablet: Tablet, folder: string | null = null,
  log: (s: string) => void = console.log): Promise<Placed> {
  const later: (() => void)[] = []
  const placed = placeAndFile(dirname(pdf), renderedEntry(pdf, recordName, mode, folders, folder), folders, tablet.roots, log, { store: tablet.store, tablet: true, later })
  await tablet.flush()
  for (const file of later) file()
  return placed
}
