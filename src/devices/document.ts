/** A device's documents when their files are in a folder on this computer. */
import { readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { DeviceDocument, DeviceFacts, MarkedPage, Reader, Warn } from './device.ts'

/** The document made of `files` in `folder`, named `name` (the first file's name, when none is given). */
export function folderDocument(folder: string, files: string[], name = files[0] ?? ''): DeviceDocument {
  return { name, files: () => files, read: (file) => readFileSync(join(folder, file)) }
}

/** A document of one file, by its path: what a Supernote's notebook is. */
export function fileDocument(path: string): DeviceDocument {
  return folderDocument(dirname(path), [basename(path)])
}

/** The paths of the files a device keeps a PDF's marks in: beside the PDF, whether or not they are there yet. */
export function marksFiles(device: Pick<DeviceFacts, 'marksFor'>, pdfPath: string): string[] {
  const folder = pdfPath.slice(0, pdfPath.length - basename(pdfPath).length)
  return device.marksFor(basename(pdfPath)).map((file) => folder + file)
}

/** A document of one file held in memory. */
export function bytesDocument(name: string, bytes: Uint8Array, file = name): DeviceDocument {
  return { name, files: () => [file], read: (wanted) => {
    if (wanted !== file) throw new Error(`${name} has no file ${wanted}`)
    return bytes
  } }
}

/**
 * The marks on a PDF, read with the PDF's own size when the device's reader wants it (a reMarkable
 * measures ink against the PDF's page) and the PDF is to hand. A reader that doesn't want it is
 * called exactly as before.
 */
export async function readMarks(reader: Reader, document: DeviceDocument, pdf: Uint8Array | undefined, warn?: Warn): Promise<MarkedPage[]> {
  if (!reader.needsPdfSize || !pdf) return reader.marks(document, warn)
  const { pdfPageSizes } = await import('../ink/pdf.ts') // pdf.js and the canvas load only when a PDF is read
  const sizes = await pdfPageSizes(pdf)
  return reader.marks(document, warn, { pdfPageSize: (page) => sizes[page - 1] })
}
