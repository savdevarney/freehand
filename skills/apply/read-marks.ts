#!/usr/bin/env node
/**
 * Read the marks on a PDF from an e-ink device: each marked page, with the ink drawn over the PDF's own page.
 *
 * A Supernote keeps your handwriting on a PDF in a `<name>.pdf.mark` file beside it. The .mark holds
 * ink only, for the pages you marked; this puts each of those pages back together (the PDF page,
 * fitted to the screen as the e-ink device showed it, with your pen in red and your highlighter as a yellow
 * tint) and pulls out what text can be read mechanically. Your AI reads the rest from the pictures.
 *
 *   node skills/apply/read-marks.ts <file.pdf> [--mark <file.pdf.mark>] [--done-page <n>] --out <dir>
 *
 * Writes `<dir>/page-<n>.png` for each marked page (n is the PDF's page number) and prints JSON:
 *
 *   {"pdf": ..., "pages": [{"page": 3, "picture": "<dir>/page-3.png", "page_text": "...",
 *      "marked": [{"kind": "underline", "text": "..."}], "handwriting": "..."}],
 *    "done_page": 12, "done_page_marked": true}
 *
 * `marked` finds underlines and highlights from where the ink sits; strike-throughs, carets, circles,
 * arrows, ticks and margin notes are not detected, so read those from the picture. `handwriting` is
 * the e-ink device's own handwriting recognition of the ink, when it has any: a hint, never the source.
 * `done_page_marked` says only that the Done page has ink on it; look at its picture to see whether
 * the box is ticked.
 *
 * To see every marked PDF at once, and what changed:
 *
 *   node skills/apply/read-marks.ts scan [<folder | file.pdf>...] [--since YYYY-MM-DD] [--state <dir>]
 *                                        [--against <commit>] [--out <dir>] [--sent <dir>] [--config <file>] [--json]
 *
 * `scan` looks through the folders you name for marked PDFs, Freehand's or not. With none named it
 * uses your config (~/.freehand/config.yml, or --config): its `marks:` folders, or else the
 * device's documents folder, for the PDFs Freehand sent.
 * At a terminal it prints a line for each marked PDF. Piped, or with --json, it also prints JSON,
 * one entry for each marked PDF: when its marks last changed (`marked_at`), each
 * marked page, and, when the PDF is one Freehand sent, what it was sent as, from the record in
 * --sent (by default the drive's freehand/sent): title, mode, round, version and source. A proof
 * also has `done_page_marked`, `applied`, and `ready`: its Done page has ink and the round is
 * still open. Nothing is drawn or written without --out.
 *
 *   --since    only pages that changed on or after a day, and only the PDFs that have one.
 *   --state    a folder you keep, to remember what you have seen. It holds a fingerprint of each
 *              marked page's ink and a time, and nothing a mark says, so it's safe to commit. With
 *              it each page is `new`, `changed` or `unchanged` since it was last drawn for you.
 *   --against  a commit of the git repo the state folder is in: compare with what was remembered
 *              then, so "what changed since that commit". It changes nothing.
 *   --out      draw the pages, as above, into `<dir>/<pdf>/page-<n>.png`: all the pages listed, or
 *              with --state (and no --since) only the new and changed ones. Those pages are then
 *              remembered in --state as seen.
 *
 * A reMarkable keeps its ink inside each document, not beside the PDF, so it is read with `scan`
 * only, from the desktop app's folder (`marks:` in the config names it, which `freehand init
 * --device remarkable` writes, or name it here). The PDFs are found by the names the tablet shows,
 * each marked page is drawn over the PDF the document carries, and the folder is read, never written.
 *
 * A page's time (`changed_at`) is the marks file's own when its ink was first seen, so the page
 * changed no later than that. Without --state, every page has the file's time. The device keeps
 * no time for each page.
 *
 * To close a proof's round when you made its edits yourself:
 *
 *   node skills/apply/read-marks.ts close <file.pdf> [--edits <n>] [--waiting "<line>"]... [--pull-request <url>]
 *                                         [--sent <dir>] [--config <file>]
 *
 * `close` writes `<record name>.applied.json` beside the proof's record, as the freehand-apply
 * skill does when your AI applies one: the day, how many edits, and the lines still waiting for
 * an answer. A closed round is no longer `ready` in a scan. It never changes or removes the proof.
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Device } from '../../src/devices/device.ts'
import { fileDocument, folderDocument, marksFiles } from '../../src/devices/document.ts'
import { deviceNamed } from '../../src/devices/index.ts'
import { isBlank } from '../../src/ink/raster.ts'
import { drawMarked, type Page } from './draw-marks.ts'
import { closeMain, main as scanMain } from './scan-marks.ts'

interface Options { pdf: string; mark?: string; donePage?: number; out: string; device?: Device }
export interface Result { pdf: string; pages: Page[]; done_page?: number; done_page_marked?: boolean }

/** This file's own opening comment, as its usage. */
function usage(): string {
  const source = readFileSync(fileURLToPath(import.meta.url), 'utf8')
  return (/\/\*\*\n([\s\S]*?)\n \*\//.exec(source)?.[1] ?? '').replace(/^ \* ?/gm, '')
}

/** The command's arguments, or a line saying what is wrong with them. */
export function options(argv: string[]): Options | string {
  const found: Record<string, string> = {}
  const rest: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const [name, inline] = argv[i].startsWith('--') ? argv[i].split(/=(.*)/s) : [argv[i]]
    if (!['--mark', '--done-page', '--out'].includes(name)) {
      if (name.startsWith('-') && name !== '-') return `unrecognized arguments: ${argv[i]}`
      rest.push(argv[i])
      continue
    }
    const value = inline ?? argv[++i]
    if (value === undefined) return `argument ${name}: expected one argument`
    found[name] = value
  }
  if (rest.length > 1) return `unrecognized arguments: ${rest.slice(1).join(' ')}`
  if (!rest.length || found['--out'] === undefined) return `the following arguments are required: ${[rest.length ? '' : 'pdf', found['--out'] === undefined ? '--out' : ''].filter(Boolean).join(', ')}`
  const done = found['--done-page']
  if (done !== undefined && !/^\s*[+-]?\d+\s*$/.test(done)) return `argument --done-page: invalid int value: '${done}'`
  return { pdf: rest[0], mark: found['--mark'], donePage: done === undefined ? undefined : Number(done), out: found['--out'] }
}

export async function readMarks(o: Options): Promise<Result> {
  const device = o.device ?? deviceNamed()
  if (device.reader.list) throw new Error(`a ${device.name}'s marks are in its documents, not in a file beside the PDF: read them with \`freehand marks scan <the desktop app's folder>\``)
  // The marks are the file named, or the files the device keeps them in beside the PDF.
  const files = o.mark ? [o.mark] : marksFiles(device, o.pdf)
  const missing = files.find((file) => !existsSync(file))
  if (missing) throw new Error(`no marks: ${missing} not found (nothing marked yet, or not synced)`)
  let marked
  try { marked = device.reader.marks(o.mark ? fileDocument(o.mark) : folderDocument(dirname(files[0]), files.map((file) => basename(file)))) } catch (e) { throw new Error(`${basename(files[0])}: ${(e as Error).message}`) }
  mkdirSync(o.out, { recursive: true })
  const pages = await drawMarked(o.pdf, marked.map((page) => ({ page, ink: page.picture() })).filter((m) => !isBlank(m.ink)), o.out)
  const result: Result = { pdf: basename(o.pdf), pages }
  if (o.donePage) {
    result.done_page = o.donePage
    result.done_page_marked = pages.some((p) => p.page === o.donePage)
  }
  return result
}

if (import.meta.main) {
  const argv = process.argv.slice(2)
  if (argv.includes('-h') || argv.includes('--help')) {
    console.log(usage())
    process.exit(0)
  }
  if (argv[0] === 'scan') process.exit(await scanMain(argv.slice(1)))
  if (argv[0] === 'close') process.exit(closeMain(argv.slice(1)))
  const o = options(argv)
  if (typeof o === 'string') {
    console.error(`usage: read-marks.ts <file.pdf> [--mark <file.pdf.mark>] [--done-page <n>] --out <dir>\nread-marks.ts: error: ${o}`)
    process.exit(2)
  }
  try {
    console.log(JSON.stringify(await readMarks(o), null, 2))
  } catch (e) {
    console.error((e as Error).message)
    process.exit(1)
  }
}
