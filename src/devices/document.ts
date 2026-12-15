/** A device's documents when their files are in a folder on this computer. */
import { readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { DeviceDocument, DeviceFacts } from './device.ts'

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
