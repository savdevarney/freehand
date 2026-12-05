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
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { readerFor } from '../../src/devices/index.ts'
import { readMarkedPage, type Marked } from '../../src/ink/marks.ts'
import { openPdf } from '../../src/ink/pdf.ts'
import { encodePng, isBlank } from '../../src/ink/raster.ts'
import { strip } from '../../src/ink/text.ts'

interface Options { pdf: string; mark?: string; donePage?: number; out: string }
interface Page { page: number; picture: string; page_text: string; marked: Marked[]; handwriting: string }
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
  const mark = o.mark ?? `${o.pdf}.mark`
  if (!existsSync(mark)) throw new Error(`no marks: ${mark} not found (nothing marked yet, or not synced)`)
  mkdirSync(o.out, { recursive: true })
  let marked
  try { marked = readerFor(mark).marks(readFileSync(mark)) } catch (e) { throw new Error(`${basename(mark)}: ${(e as Error).message}`) }
  const pdf = await openPdf(readFileSync(o.pdf))
  const pages: Page[] = []
  try {
    for (const page of marked) {
      const ink = page.picture()
      if (isBlank(ink) || page.page < 1 || page.page > pdf.pages) continue
      const read = await readMarkedPage(page, ink, await pdf.page(page.page), strip)
      const picture = join(o.out, `page-${page.page}.png`)
      writeFileSync(picture, encodePng(read.picture))
      pages.push({ page: read.page, picture, page_text: read.page_text, marked: read.marked, handwriting: read.handwriting })
    }
  } finally {
    await pdf.close()
  }
  pages.sort((a, b) => a.page - b.page)
  const result: Result = { pdf: basename(o.pdf), pages }
  if (o.donePage) {
    result.done_page = o.donePage
    result.done_page_marked = pages.some((p) => p.page === o.donePage)
  }
  return result
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const argv = process.argv.slice(2)
  if (argv.includes('-h') || argv.includes('--help')) {
    console.log(usage())
    process.exit(0)
  }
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
