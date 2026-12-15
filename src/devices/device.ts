/**
 * What Freehand needs from an e-ink device's files, whatever the device: a notebook's pages, and
 * the marks made on a PDF. A device is one folder beside this file with a reader that turns its
 * own format into these; the page tracker (src/ink/pages.ts) and the marks reader
 * (src/ink/marks.ts) never see the format itself.
 */
import type { Gray } from '../ink/raster.ts'
import type { DeviceFacts } from './facts.ts'

export type { DeviceFacts }

/** A rectangle on a page's picture, in its pixels: left, top, right, bottom. */
export type Box = [x0: number, y0: number, x1: number, y1: number]

/** One page of ink. */
export interface InkPage {
  /** The page as drawn: dark ink on white, with the device's page template if it has one. */
  picture(): Gray
  /** The device's own handwriting recognition of the page, or '' when it has none. A hint, never the source. */
  recognition(): string
}

/** A heading the writer marked: where its ink is, and its level (1 is the top). */
export interface Heading { level: number; box: Box }

/** A keyword, and where on the page the writer put it. */
export interface Tagged { keyword: string; box: Box }

/**
 * A link the writer made from some ink. One of: a page (of this notebook, or of the notebook
 * named), a file on the device, or a web address.
 */
export interface Link {
  box: Box | undefined
  /** The device's id for the page it goes to. */
  page?: string
  /** The device's id for the notebook that page is in, when it gives one. */
  notebook?: string
  /** The file it goes to, as the device names it. */
  file?: string
  url?: string
}

/** One of a page's writing layers, for devices that have them. */
export interface InkLayer {
  /** The layer's name, as the writer sees it on the device. */
  name: string
  /** Whether the writer has it showing. */
  showing: boolean
  /** The layer's ink alone, on white. */
  picture(): Gray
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
  /** Where each of those headings is, from the top of the page down, when the device records it. */
  headings: Heading[]
  /** Where each keyword was put, when the device records it. */
  tagged: Tagged[]
  /** The links that start on this page. */
  links: Link[]
  /** The page's ink without its template: every layer that is showing, on white. */
  ink(): Gray
  /** The writing layers, top first. One layer on a device that has no layers. */
  layers(): InkLayer[]
}

export interface Notebook {
  /** The device's own id for the notebook, which stays the same when it is renamed, if it gives one. */
  id: string | undefined
  pages: NotebookPage[]
}

/** The ink on one page of a PDF. */
export interface MarkedPage extends InkPage {
  /** The PDF's page number, from 1. */
  page: number
}

/** Told about anything a person should know that didn't stop the reading, in a sentence. */
export type Warn = (message: string) => void

/**
 * One thing the device keeps, as the files that make it up: a notebook, or the marks on a PDF. A
 * Supernote's is one file. A device that keeps a notebook as a folder of files lists and reads them
 * all the same way, and a reader never needs to know where on disk they are.
 */
export interface DeviceDocument {
  /** The document's name as the person sees it. */
  name: string
  /** The names of its files, each relative to the document. */
  files(): string[]
  /** One of those files, whole. */
  read(file: string): Uint8Array
}

/** What a reader may be told about the PDF the marks are on. */
export interface MarksOptions {
  /** How big the PDF's page is, in points, from 1. Only a reader with `needsPdfSize` uses it. */
  pdfPageSize?: (page: number) => { width: number; height: number } | undefined
}

/**
 * One document a device keeps, as the person sees it: its name, the folder it is in, what it is,
 * when it changed, and a handle that reads its files. A device whose files are named by id (a
 * reMarkable) lists its documents this way; a device with no list is its folder's files, each
 * file one document, as a Supernote's are (src/devices/document.ts).
 */
export interface ListedDocument {
  /** The name the person sees, without an extension. Unique in its folder. */
  name: string
  /** The folder it is in as the person sees it, from the top: '' at the top, otherwise 'Books/Reading'. */
  folder: string
  /** A notebook, a PDF (which may have marks on it) or something else the device keeps. */
  kind: 'notebook' | 'pdf' | 'other'
  /** When it last changed (ISO 8601), or '' when the device doesn't say. */
  changed: string
  /** Whether anything is written on it. A PDF with no ink has no marks to read. */
  ink: boolean
  /** The device's own id for it. */
  id: string
  /** The files of the document: what `Reader.notebook` and `Reader.marks` read. */
  document(): DeviceDocument
  /** The PDF itself, for a PDF. */
  pdf(): Uint8Array | undefined
}

export interface Reader {
  /** Reads a notebook. */
  notebook(document: DeviceDocument, warn?: Warn): Notebook
  /** Reads the marks made on a PDF, from the document of the files the device keeps them in. */
  marks(document: DeviceDocument, warn?: Warn, options?: MarksOptions): MarkedPage[]
  /** True when `marks` needs `options.pdfPageSize`: the ink is measured against the PDF's page. */
  needsPdfSize?: boolean
  /**
   * The documents in a folder of this device's files, when they are not simply the folder's files
   * (a reMarkable's folder holds `<id>.metadata`, `<id>.content` and `<id>/`, and the names are in
   * the metadata). Left out by a device whose documents are its files.
   */
  list?(folder: string, warn?: Warn): ListedDocument[]
}

/** A device: its facts, and the reader that turns its files into pages and marks. */
export interface Device extends DeviceFacts {
  reader: Reader
}
