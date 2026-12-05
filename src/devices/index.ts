/** The devices Freehand reads, and which one a file belongs to. */
import type { Reader } from './device.ts'
import { supernote } from './supernote/notebook.ts'

export const READERS: Record<string, Reader> = { supernote }

/** The reader for a file, by its ending. Today every notebook and marks file is a Supernote's. */
export function readerFor(_path: string): Reader {
  return supernote
}
