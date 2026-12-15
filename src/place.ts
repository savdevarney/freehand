/**
 * Placing a PDF on the e-ink device's folders: the rules every placer shares. The freehand script
 * places into Drive (script/paper.ts); `freehand paper --place` places into the same folders on disk,
 * as a sync app keeps them (cli/place.ts). Both describe their storage as a Store, and this decides
 * what happens. Pure: no Node or Google APIs.
 *
 * - A proof is always a new file in the proofs folder: a proof is never replaced. One already there
 *   by its name (`<title> - proof <n>.pdf`) was sent already, by a run that stopped before it could
 *   record it: it's kept as it is, marks and all, and not made twice.
 * - A reading copy goes over its old file (so the device keeps its marks beside it, by name), or is
 *   created. Only a file Freehand's own record says it placed is ever replaced: a PDF of that name
 *   that is the person's own is left alone, and the copy goes beside it as `<title> (2).pdf`. Before a copy with marks is rewritten, the old PDF and its marks (the files `marksFor` names:
 *   the device decides where they are) are kept in kept/<name>/<time>/.
 * - Sending the same thing twice changes nothing. An entry carries a fingerprint of what it was
 *   made from (the words, the pictures, the page and the renderer), and each record is filed with
 *   it. A copy whose newest record has the same fingerprint is left as it is, marks and all. A
 *   proof whose title's newest proof has the same fingerprint is not sent as another round. So two
 *   senders, or one sender whose own note of what it sent was lost, can't send a thing twice.
 * - Folders are found by the IDs paper.yml gives, or else by settings.json's (documents, copies or
 *   proofs); any missing folder below one is made.
 */

/** One PDF in a batch, as Send to paper writes it (skills/send/send-to-paper.ts, paper-batch.json). */
export interface PaperEntry {
  file: string // the PDF's name inside the batch
  source: string
  mode: 'copy' | 'proof'
  path: string // the full path, from the top of the drive
  // The nearest folder whose ID paper.yml knows; with no ID, `setting` names which of settings.json's
  // folders it is, so a repo needs no Drive IDs at all.
  folder: { path: string; id: string; setting?: 'documents' | 'copies' | 'proofs' }
  under: string[] // folders below that one, made if missing
  name: string
  record?: string // the record's file inside the batch, filed in sent/ as <record_name>.json
  snapshot?: string // the snapshot's file, filed beside it as <record_name>.md
  record_name?: string
  fingerprint?: string
  commit?: string
  pages?: number
  done_page?: number
}

export interface Batch { paper: 1; artifact: string; commit: string; created: string; entries: PaperEntry[] }

/**
 * A tree of folders and files: Drive, or a folder on disk. `Folder` and `File` are whatever the
 * storage uses (a Drive folder, a path); `Pdf` is the bytes as it holds them.
 */
export interface Store<Folder, File, Pdf> {
  /** A folder by its ID (Drive) or path (disk). */
  folder(id: string): Folder
  /** The folder of that name inside, made if missing. */
  child(folder: Folder, name: string): Folder
  /** The file of that name inside, if there is one. */
  file(folder: Folder, name: string): File | null
  /** A file's ID (Drive) or path (disk). */
  idOf(file: File): string
  /** A new file; returns its ID or path. */
  create(folder: Folder, name: string, pdf: Pdf): string
  /** New contents for an existing file, which keeps its ID or path; returns it. */
  replace(file: File, pdf: Pdf): string
  copy(file: File, to: Folder, name: string): void
}

/** The person's folders: from settings.json (IDs in Drive, paths on disk). */
export interface Roots { documents: string; copies: string; proofs: string; kept: string }

/**
 * What became of one PDF. `already`: a proof of that name was there, from a run that stopped before
 * recording it. `unchanged`: nothing was written, because the newest record of this title was made
 * from the same words, pictures and page; a proof's `fileId` is then empty, since no round was made.
 * `renamed`: the copy's name was taken by a PDF Freehand didn't place, so it went by this name.
 */
export interface Placed { fileId: string; created?: true; kept?: string | false; already?: true; unchanged?: true; renamed?: string }

/**
 * Put one PDF where its entry says. `stamp` names the kept folder, if a marked copy is rewritten.
 * `last` gives the fingerprint the newest record of this entry's title and mode was filed with, or
 * null: it is asked only when the answer could matter, since a placer may have to search for it.
 * `ours` says whether Freehand's own records show it placed the file with this ID or path.
 * `marksFor` is the device's: the names of the files that hold a PDF's marks, in the PDF's folder.
 */
export function placeEntry<F, Fi, P>(store: Store<F, Fi, P>, e: PaperEntry, pdf: P, roots: Roots, stamp: string, last: () => string | null, ours: (fileId: string) => boolean,
  marksFor: (pdfName: string) => string[]): Placed {
  const same = (): boolean => !!e.fingerprint && last() === e.fingerprint
  if (!/\.pdf$/i.test(e.name) || e.name.includes('/')) throw new Error(`not a PDF name: ${e.name}`)
  if (e.under.some((p) => !p || p === '.' || p === '..' || p.includes('/'))) throw new Error(`not a folder path: ${e.under.join('/')}`)
  const id = e.folder.id || (e.folder.setting && roots[e.folder.setting])
  if (!id) throw new Error(`no folder for ${e.path}: the entry has no folder ID and no setting`)
  let folder = store.folder(id)
  for (const name of e.under) folder = store.child(folder, name)
  if (e.mode === 'proof') {
    const sent = store.file(folder, e.name)
    if (sent) return { fileId: store.idOf(sent), already: true }
    if (same()) return { fileId: '', unchanged: true }
    return { fileId: store.create(folder, e.name, pdf), created: true }
  }
  if (e.mode !== 'copy') throw new Error(`unknown mode: ${String(e.mode)}`)
  // The first name that is free or is Freehand's own earlier copy. A PDF of that name Freehand didn't place is the person's.
  const base = e.name.replace(/\.pdf$/i, '')
  let [name, old] = [e.name, store.file(folder, e.name)]
  for (let n = 2; old && !ours(store.idOf(old)); n++) {
    if (n > 100) throw new Error(`${e.name} and ${base} (2..100).pdf are all taken by files Freehand didn't place`)
    name = `${base} (${n}).pdf`
    old = store.file(folder, name)
  }
  const renamed = name === e.name ? {} : { renamed: name }
  if (!old) return { fileId: store.create(folder, name, pdf), created: true, ...renamed } // gone from the device: put it back, even unchanged
  if (same()) return { fileId: store.idOf(old), unchanged: true, ...renamed }
  const kept = keepMarked(store, folder, old, name, roots, stamp, marksFor)
  return { fileId: store.replace(old, pdf), kept, ...renamed }
}

/** Before a marked copy is rewritten: its PDF and the files the device keeps its marks in, copied to kept/<name>/<stamp>/. */
function keepMarked<F, Fi, P>(store: Store<F, Fi, P>, folder: F, pdf: Fi, name: string, roots: Roots, stamp: string, marksFor: (pdfName: string) => string[]): string | false {
  const marks = marksFor(name).flatMap((file) => { const found = store.file(folder, file); return found ? [{ file, found }] : [] })
  if (!marks.length) return false
  const base = name.replace(/\.pdf$/i, '')
  const home = store.child(store.folder(roots.kept), base) // roots.kept only now: it may be made on first use
  // A kept copy is never written over: a second one in the same second goes in a folder of its own.
  for (let n = 1; n <= 100; n++) {
    const at = n > 1 ? `${stamp} (${n})` : stamp
    const dest = store.child(home, at)
    if (store.file(dest, name)) continue
    store.copy(pdf, dest, name)
    for (const { file, found } of marks) store.copy(found, dest, file)
    return `kept/${base}/${at}`
  }
  throw new Error(`too many copies of ${name} kept in the same second`)
}
