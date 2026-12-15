/**
 * The reMarkable's facts, kept apart from its reader so what places PDFs and notices files (the
 * freehand script, `freehand paper --place`, `freehand watch`) can know them without carrying the
 * reader.
 *
 * A reMarkable syncs nothing to a folder of yours. Its PDFs go to the tablet itself (through
 * reMarkable's cloud or the USB web page), and its ink comes back through the desktop app's copy
 * of the tablet's files, which is read and never written. So `folders` are the tablet's own, not a
 * synced drive's, and `sends` is 'direct'.
 */
import type { DeviceFacts } from '../facts.ts'

/**
 * The tablet keeps a PDF's ink inside the PDF's document, not in a file beside it. Freehand still
 * names it `<pdf>.mark` (the way a Supernote does), as a virtual file: the stores (send/cloud.ts,
 * send/usb.ts) answer for it, so "keep a marked copy first" knows the document has ink.
 */
const MARK = /\.mark$/i

export const remarkableFacts: DeviceFacts = {
  name: 'remarkable',
  // 3:4, like Freehand's own page. A reMarkable 2 is 10.3 in (1404 x 1872) and a Paper Pro is
  // 11.8 in (1620 x 2160); the shape is what a page is laid out for, so one page fits both. The
  // Paper Pro Move is smaller (7.3 in) and its grid isn't confirmed yet (see the README).
  page: { width: 6, height: 8 },
  // On the tablet, from the top of its folder tree. There are no notebooks to send to, and reading
  // is from the desktop app's folder, which config.yml names (`notebooks:` and `marks:`).
  folders: { notebooks: '', documents: 'Freehand' },
  // The desktop app rewrites a document's .metadata when the document changes. It is the file in
  // the app's folder that a watcher can see change (the ink is a level down, in <id>/<page>.rm).
  inkFiles: (name) => /\.metadata$/i.test(name),
  marksFor: (pdfName) => [`${pdfName}.mark`],
  marksOf: (name) => (MARK.test(name) ? name.replace(MARK, '') : null),
  sends: 'direct',
}
