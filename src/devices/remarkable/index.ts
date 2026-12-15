/**
 * The reMarkable reader. NOT WIRED IN YET: nothing in Freehand imports this folder, and the
 * device list (src/devices/index.ts) doesn't name it. It is written from the open readers' code
 * and their sample files, and has not been tried on a reMarkable (see README.md).
 *
 * A reMarkable document is several files, not one, so the document-based functions are the real
 * reader: they take a `DocumentFiles` (a folder, an `.rmdoc`, or files in memory). `remarkable`
 * is shaped like the other devices' `Reader` for the one case that fits it, an `.rmdoc` file,
 * which is what the tablet's USB web page and reMarkable's cloud hand out.
 */
import type { MarkedPage, Notebook, Reader, Warn } from '../device.ts'
import { marks, notebook, zipFiles } from './document.ts'

export { drawScene, drawStrokes } from './draw.ts'
export { folderFiles, listDocuments, marks, memoryFiles, notebook, pdfOf, readDocument, zipFiles } from './document.ts'
export type { DocumentFiles, DocumentInfo, DocumentRead, MarksOptions, PageRef, PdfPageSize } from './document.ts'
export { parseRm } from './rm.ts'
export type { Scene } from './rm.ts'

export const remarkable: Reader = {
  /** A notebook from an `.rmdoc`. */
  notebook(file: Uint8Array, warn?: Warn): Notebook {
    return notebook(zipFiles(file), undefined, warn)
  },
  /** The marks on a PDF, from an `.rmdoc` of a PDF document. */
  marks(file: Uint8Array, warn?: Warn): MarkedPage[] {
    return marks(zipFiles(file), undefined, { warn })
  },
}
