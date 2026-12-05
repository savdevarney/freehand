/**
 * What Freehand needs from an e-ink device's files, whatever the device: a notebook's pages, and
 * the marks made on a PDF. A device is one folder beside this file with a reader that turns its
 * own format into these; the page tracker (src/ink/pages.ts) and the marks reader
 * (src/ink/marks.ts) never see the format itself.
 */
import type { Gray } from '../ink/raster.ts'

/** One page of ink. */
export interface InkPage {
  /** The page as drawn: dark ink on white, with the device's page template if it has one. */
  picture(): Gray
  /** The device's own handwriting recognition of the page, or '' when it has none. A hint, never the source. */
  recognition(): string
}

/** A page of a notebook. */
export interface NotebookPage extends InkPage {
  /** The device's own id for the page, which stays the same when pages move, if it gives one. */
  id: string | undefined
  /** The day the page was made (yyyy-mm-dd), when the device records it. */
  created: string | undefined
  /** A fingerprint of the page's ink, to tell whether it changed. Holds nothing the page says. */
  fingerprint(): string
  /** Words the writer tagged the page with on the device. */
  keywords: string[]
  /** Headings the writer marked on the page, as the device stores them. */
  titles: string[]
}

export interface Notebook { pages: NotebookPage[] }

/** The ink on one page of a PDF. */
export interface MarkedPage extends InkPage {
  /** The PDF's page number, from 1. */
  page: number
}

export interface Reader {
  /** Reads a notebook file. */
  notebook(file: Uint8Array): Notebook
  /** Reads the marks made on a PDF, from the file the device keeps them in. */
  marks(file: Uint8Array): MarkedPage[]
}
