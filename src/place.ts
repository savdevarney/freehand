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
 *   created. Before a copy with marks is rewritten, the old PDF and its .mark are kept in
 *   kept/<name>/<time>/.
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

export interface Placed { fileId: string; created?: true; kept?: string | false; already?: true }

/** Put one PDF where its entry says. `stamp` names the kept folder, if a marked copy is rewritten. */
export function placeEntry<F, Fi, P>(store: Store<F, Fi, P>, e: PaperEntry, pdf: P, roots: Roots, stamp: string): Placed {
  if (!/\.pdf$/i.test(e.name) || e.name.includes('/')) throw new Error(`not a PDF name: ${e.name}`)
  if (e.under.some((p) => !p || p === '.' || p === '..' || p.includes('/'))) throw new Error(`not a folder path: ${e.under.join('/')}`)
  const id = e.folder.id || (e.folder.setting && roots[e.folder.setting])
  if (!id) throw new Error(`no folder for ${e.path}: the entry has no folder ID and no setting`)
  let folder = store.folder(id)
  for (const name of e.under) folder = store.child(folder, name)
  if (e.mode === 'proof') {
    const sent = store.file(folder, e.name)
    return sent ? { fileId: store.idOf(sent), already: true } : { fileId: store.create(folder, e.name, pdf), created: true }
  }
  if (e.mode !== 'copy') throw new Error(`unknown mode: ${String(e.mode)}`)
  const old = store.file(folder, e.name)
  if (!old) return { fileId: store.create(folder, e.name, pdf), created: true }
  const kept = keepMarked(store, folder, old, e.name, roots, stamp)
  return { fileId: store.replace(old, pdf), kept }
}

/** Before a marked copy is rewritten: its PDF and .mark, copied to kept/<name>/<stamp>/. */
function keepMarked<F, Fi, P>(store: Store<F, Fi, P>, folder: F, pdf: Fi, name: string, roots: Roots, stamp: string): string | false {
  const mark = store.file(folder, `${name}.mark`)
  if (!mark) return false
  const base = name.replace(/\.pdf$/i, '')
  const dest = store.child(store.child(store.folder(roots.kept), base), stamp) // roots.kept only now: it may be made on first use
  store.copy(pdf, dest, name)
  store.copy(mark, dest, `${name}.mark`)
  return `kept/${base}/${stamp}`
}
