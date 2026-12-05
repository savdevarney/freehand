#!/usr/bin/env node
/**
 * Show how a notebook (.note) or a marks file (.mark) is stored, for a bug report.
 *
 *   node skills/read/inspect-file.ts <file.note | file.pdf.mark>
 *
 * Prints JSON: the file's version and the e-ink device it was made on, and for each page how it is
 * stored: its template, its layers and how big each is, whether it has handwriting recognition,
 * and how many keywords, headings and links it has. It holds nothing a page says: no ink, no
 * recognised text, no keyword, no link target, and no id of the notebook or its pages. So when
 * Freehand can't read a file, or draws a page wrong, this is safe to paste into an issue.
 *
 * `readable` is true for a page Freehand can draw, or the reason it can't. A file from a newer
 * e-ink device version than this Freehand knows has `read_as`: the version it was read as.
 */
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { readerFor } from '../../src/devices/index.ts'

/** This file's own opening comment, as its usage. */
function usage(): string {
  const source = readFileSync(fileURLToPath(import.meta.url), 'utf8')
  return (/\/\*\*\n([\s\S]*?)\n \*\//.exec(source)?.[1] ?? '').replace(/^ \* ?/gm, '')
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const argv = process.argv.slice(2)
  if (argv.length !== 1 || argv[0] === '-h' || argv[0] === '--help') {
    console.log(usage())
    process.exit(argv.length === 1 || !argv.length ? 0 : 1)
  }
  try {
    console.log(JSON.stringify(readerFor(argv[0]).inspect(readFileSync(argv[0])), null, 2))
  } catch (e) {
    console.error(`${basename(argv[0])}: ${(e as Error).message}`)
    process.exit(1)
  }
}
