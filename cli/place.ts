/**
 * Placing on disk: the PDFs Send to paper renders, saved straight into the e-ink device's folders as
 * a sync app (Google Drive for desktop, say) keeps them on this computer. The sync app takes them to
 * the device. The rules are the freehand script's own (src/place.ts); only the storage differs.
 *
 * The folders come from the same freehand/settings.json the script reads: its "folder" paths (from
 * the top of the drive) are joined to where the drive is on disk. So one settings file serves both,
 * and nothing here needs a Drive ID.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { placeEntry, type Batch, type Placed, type Roots, type Store } from '../src/place.ts'

/** A folder on disk, as src/place.ts's Store: folders and files are paths. */
export const diskStore: Store<string, string, Buffer> = {
  folder: (path) => {
    if (!existsSync(path)) throw new Error(`no folder at ${path}`)
    return path
  },
  child: (folder, name) => { mkdirSync(join(folder, name), { recursive: true }); return join(folder, name) },
  file: (folder, name) => (existsSync(join(folder, name)) ? join(folder, name) : null),
  create: (folder, name, pdf) => { writeFileSync(join(folder, name), pdf); return join(folder, name) },
  replace: (file, pdf) => { writeFileSync(file, pdf); return file }, // same name, so the device keeps the .mark beside it
  copy: (file, to, name) => { copyFileSync(file, join(to, name)) },
}

/** The person's folders on disk, and where records go. */
export interface LocalFolders extends Roots { sent: string; timeZone?: string }

/** `~` and relative paths, made absolute. */
export function expand(path: string): string {
  return resolve(path.startsWith('~/') || path === '~' ? join(homedir(), path.slice(1)) : path)
}

/**
 * The folders from settings.json, on disk: each `folder` path joined to `drive` (where the top of
 * the drive is, for example ~/Library/CloudStorage/GoogleDrive-<account>/My Drive).
 */
export function localFolders(drive: string, settingsFile = join(drive, 'freehand', 'settings.json')): LocalFolders {
  const s = JSON.parse(readFileSync(settingsFile, 'utf8')) as Record<string, { folder?: string } | string | number | undefined> & { timeZone?: string }
  const at = (key: string, required = true): string => {
    const v = s[key]
    const folder = typeof v === 'object' && v ? v.folder : undefined
    if (!folder) {
      if (required) throw new Error(`${settingsFile}: "${key}" has no "folder" path, so it can't be found on disk`)
      return ''
    }
    return join(drive, folder)
  }
  const sent = at('sent')
  return { documents: at('documents', false) || at('copies'), copies: at('copies'), proofs: at('proofs'), sent, kept: join(dirname(sent), 'kept'), timeZone: s.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone }
}

/** The time a kept copy is filed under: yyyy-MM-ddTHHmm in the person's zone. */
export function stamp(timeZone = 'UTC', d = new Date()): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).map((x) => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day}T${p.hour}${p.minute}`
}

/**
 * Places every PDF in the batches Send to paper rendered into `out` (out/1/paper-batch.json, ...),
 * and files each record and snapshot in the sent folder, as the script does after a download.
 */
export function placeBatches(out: string, folders: LocalFolders, log: (s: string) => void = console.log): { path: string; placed: Placed }[] {
  const done: { path: string; placed: Placed }[] = []
  // The kept folder is made only when a marked copy needs it, as in the script.
  const roots = { ...folders, get kept(): string { mkdirSync(folders.kept, { recursive: true }); return folders.kept } }
  for (let n = 1; existsSync(join(out, String(n), 'paper-batch.json')); n++) {
    const dir = join(out, String(n))
    const batch = JSON.parse(readFileSync(join(dir, 'paper-batch.json'), 'utf8')) as Batch
    for (const e of batch.entries) {
      const placed = placeEntry(diskStore, e, readFileSync(join(dir, e.file)), roots, stamp(folders.timeZone))
      if (e.record && e.snapshot && e.record_name) {
        if (e.record_name.includes('/')) throw new Error(`not a record name: ${e.record_name}`)
        mkdirSync(folders.sent, { recursive: true })
        const record = { ...(JSON.parse(readFileSync(join(dir, e.record), 'utf8')) as Record<string, unknown>), pdf_path: placed.fileId }
        writeFileSync(join(folders.sent, `${e.record_name}.json`), JSON.stringify(record, null, 2) + '\n')
        copyFileSync(join(dir, e.snapshot), join(folders.sent, `${e.record_name}.md`))
      }
      log(`placed ${e.path}${placed.kept ? ` (the marked copy kept in ${placed.kept})` : ''}`)
      done.push({ path: e.path, placed })
    }
  }
  return done
}
