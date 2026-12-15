/**
 * The tree of folders and PDFs a reMarkable shows, as the two ways to send read it (usb.ts, cloud.ts),
 * and the name rules both Stores share. A reMarkable names a document without its extension
 * ("Reading", not "Reading.pdf"); Freehand's rules (src/place.ts) are written in file names, so a
 * PDF's file name here is its visible name plus ".pdf".
 */

export type Kind = 'folder' | 'pdf' | 'other'

/** One folder or document. `parent` is a folder's id, or '' for the top. */
export interface Node {
  id: string
  name: string // the name the tablet shows
  parent: string
  kind: Kind
  /** A PDF that has handwriting on it (the tablet keeps that in the document, not in a file beside it). */
  marked: boolean
}

export class Tree {
  private byId = new Map<string, Node>()

  constructor(nodes: Node[] = []) {
    for (const n of nodes) this.add(n)
  }

  add(n: Node): void { this.byId.set(n.id, n) }
  get(id: string): Node | undefined { return this.byId.get(id) }
  children(parent: string): Node[] { return [...this.byId.values()].filter((n) => n.parent === parent) }
  folderNamed(parent: string, name: string): Node | undefined { return this.children(parent).find((n) => n.kind === 'folder' && n.name === name) }

  /** The PDF with this file name ("Reading.pdf") in the folder: a document shown as "Reading". */
  pdfNamed(parent: string, fileName: string): Node | undefined {
    return this.children(parent).find((n) => n.kind === 'pdf' && pdfFileName(n.name) === fileName)
  }

  /**
   * A folder by what a Store is given: a path from the top ("/", "/Freehand/proofs") or the id of a
   * folder that exists. `make` creates a missing folder of a path; without it a missing one is an error.
   */
  folder(id: string, make?: (parent: string, name: string) => Node): string {
    if (!id.startsWith('/')) {
      if (id === '') return ''
      const n = this.get(id)
      if (!n || n.kind !== 'folder') throw new Error(`no folder with id ${id} on the reMarkable`)
      return n.id
    }
    let at = ''
    for (const name of id.split('/').filter(Boolean)) {
      if (name === '.' || name === '..') throw new Error(`not a folder path: ${id}`)
      const found = this.folderNamed(at, name)
      if (found) at = found.id
      else if (make) at = make(at, name).id
      else throw new Error(`no folder "${name}" on the reMarkable (looking for ${id})`)
    }
    return at
  }
}

/** The file name a document shows as: "Reading" is "Reading.pdf". */
export const pdfFileName = (visibleName: string): string => `${visibleName}.pdf`

/** The name the tablet shows for a PDF file name, or an error for one that isn't a PDF's. */
export function visibleName(fileName: string): string {
  if (!/\.pdf$/i.test(fileName) || fileName.includes('/') || fileName.length <= 4) throw new Error(`not a PDF name: ${fileName}`)
  return fileName.slice(0, -4)
}
