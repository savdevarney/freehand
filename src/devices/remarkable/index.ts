/**
 * The reMarkable reader, as the device profile asks for it (src/devices/device.ts). Written from
 * the open readers' code and their sample files, and not tried on a reMarkable (see README.md).
 *
 * A reMarkable document is several files, so a reader takes a `DeviceDocument`: the files of one
 * document in xochitl's layout (a folder's, or one `.rmdoc`, a zip of them). `list` finds the
 * documents in the desktop app's folder, with the names the person sees.
 */
import type { MarkedPage, MarksOptions, Notebook, Reader, Warn } from '../device.ts'
import type { DeviceDocument } from '../device.ts'
import { documentFiles, listFolder, marks, notebook } from './document.ts'

export { drawScene, drawStrokes } from './draw.ts'
export { documentFiles, folderFiles, listDocuments, listFolder, marks, memoryFiles, notebook, pdfOf, readDocument, zipFiles } from './document.ts'
export type { DocumentFiles, DocumentInfo, DocumentRead, PageRef, PdfPageSize } from './document.ts'
export { remarkableFacts } from './files.ts'
export { parseRm } from './rm.ts'
export type { Scene } from './rm.ts'

export const remarkable: Reader = {
  notebook(document: DeviceDocument, warn?: Warn): Notebook {
    return notebook(documentFiles(document), undefined, warn)
  },
  marks(document: DeviceDocument, warn?: Warn, options?: MarksOptions): MarkedPage[] {
    return marks(documentFiles(document), undefined, { warn, pdfPageSize: options?.pdfPageSize })
  },
  // Ink is measured in the tablet's units: a PDF page's size in points says how big the picture is.
  needsPdfSize: true,
  list: listFolder,
}
