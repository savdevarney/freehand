/**
 * The Supernote's facts: where it keeps its folders and what its files are called. Kept apart from
 * its reader so what places PDFs and notices files (src/place.ts, src/watch.ts, and the freehand
 * script) can know them without carrying the reader.
 */
import type { DeviceFacts } from '../facts.ts'

/** A Supernote keeps a PDF's marks in `<name>.mark` beside it. */
const MARK = /\.mark$/i

export const supernoteFacts: DeviceFacts = {
  name: 'supernote',
  page: { width: 6, height: 8 }, // inches: 3:4, as e-ink devices are
  folders: { notebooks: 'Supernote/Note', documents: 'Supernote/Document' },
  inkFiles: (name) => {
    const n = name.toLowerCase()
    return (n.endsWith('.note') || n.endsWith('.mark')) && !n.includes('_conflict_')
  },
  marksFor: (pdfName) => [`${pdfName}.mark`],
  marksOf: (name) => (MARK.test(name) ? name.replace(MARK, '') : null),
}
