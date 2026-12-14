#!/usr/bin/env node
/**
 * Supernote files: see how one is stored, make a notebook with your images in it, or add an image
 * to a notebook you already have.
 *
 *   node src/devices/supernote/cli.ts inspect <file.note | file.pdf.mark>
 *   node src/devices/supernote/cli.ts note <image>... --out <name.note> [--device nomad|manta|a6x] [--like <file.note>]
 *                                          [--as element|layer|ink|template] [--at top|middle|fill]
 *   node src/devices/supernote/cli.ts add <image>... --to <notebook.note> [--after <page>]
 *                                         [--as element|layer|ink|template] [--at top|middle|fill]
 *                                         [--out <copy.note>] [--backups <folder>]
 *
 * `inspect` prints JSON: the file's version and the e-ink device it was made on, and for each page
 * how it is stored: its template, its layers and how big each is, whether it has handwriting
 * recognition, and how many keywords, headings and links it has. It holds nothing a page says: no
 * ink, no recognised text, no keyword, no link target, and no id of the notebook or its pages. So
 * when Freehand can't read a file, or draws a page wrong, this is safe to paste into an issue.
 * `readable` is true for a page Freehand can draw, or the reason it can't. A file from a newer
 * device version than this Freehand knows has `read_as`: the version it was read as.
 *
 * `note` makes a new notebook with one page for each image (PNG, JPEG, WebP, GIF or SVG), to write
 * on with the pen. Put the file in the Supernote's Note folder and sync. Experimental: Ratta doesn't
 * publish the format, so a new device or a device update can need a new pattern. It only ever makes
 * a new file, and never changes a notebook the device wrote or writes over a file that is there.
 *
 *   --device  which Supernote the notebook is for (default nomad). --like <file.note> takes the
 *             pattern from a notebook your own device wrote instead: the surest match.
 *   --as      where the image goes. `element` (default): the way the device keeps a picture it
 *             was given, on the main layer and in the page's list of what is on it, so the device
 *             draws it again when something rewrites the page (a plugin, or the device itself).
 *             Experimental, and only for a Nomad or a Manta; on another device the default is
 *             `layer`. `layer`: on a layer of its own, over the page's template, to hide when you
 *             like. `ink`: on the main layer, with your ink. `template`: as the page's template,
 *             in place of the one it would have had. `layer`, `ink` and `template` are only
 *             painted on, and a page rewritten on the device can lose them.
 *   --at      `top` (default): at the top of the page, with room to write under it. `middle`, or
 *             `fill`: over the whole page. (It was called --place, which still works.)
 *
 * It prints the notebook's path, and each page's image and where it went.
 *
 * `add` puts each image on a new page of a notebook the device wrote: at the end, or just after
 * the page `--after` names (0 puts them first). Experimental, and careful: nothing the device wrote
 * is changed or moved, only the notebook's list of pages is written again, and every page that was
 * there is checked against the old file before anything is saved. A new page has the template of
 * the page it follows (dots, lines, your own), with the image over it. Sync the device before, so
 * the file here is the latest, and after, before writing in that notebook again.
 *
 *   --to       the notebook to add to. It is changed where it is, after a copy of it as it was is
 *              kept in --backups (default ~/.freehand/backups).
 *   --out      write the result here instead, and leave the notebook alone. It must be a new file:
 *              one that is already there is never written over (not even the notebook itself).
 *   --as, --at  as for `note`.
 *
 * It prints the notebook, the page each image is on, how many pages it has now, and the copy kept.
 * `note` is there when the pages went somewhere other than asked, and says why.
 */
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { Wrong, addPages } from './add.ts'
import { parse } from './format.ts'
import { PLACINGS, imagePicture, type Placing } from './image.ts'
import { inspect } from './notebook.ts'
import { PATTERNS, patternFrom, placedFor, writeNotebook, type NewPage, type Pattern, type Where } from './write.ts'

const WHERES: readonly Where[] = ['element', 'layer', 'ink', 'template']

/** An image as a new page: the picture, where it goes, and for a picture element where it is and the image itself. */
async function pageOf(image: string, screen: { width: number; height: number }, placing: Placing, where: Where): Promise<NewPage> {
  try {
    const picture = await imagePicture(readFileSync(image), screen, placing)
    return { picture: picture.page, where, ...(where === 'element' ? { element: { rect: picture.rect, original: picture.original } } : {}) }
  } catch (e) { throw new Asked(`${basename(image)}: ${(e as Error).message}`) }
}

/** `--as` as asked, or the device's default. A picture element needs the device's digitizer. */
function whereFor(asked: string | undefined, pattern: Pattern): Where {
  if (asked === undefined) return placedFor(pattern)
  if (!(WHERES as readonly string[]).includes(asked)) throw new Asked(`--as: no "${asked}". Use ${WHERES.join(', ')}`)
  if (asked === 'element' && !pattern.digitizer) throw new Asked(`--as element: not known for the ${pattern.name} yet. Use --as layer`)
  return asked as Where
}

/** Thrown for a mistake in what was asked: printed, and the command exits 2. */
class Asked extends Error {}

/** This file's own opening comment, as its usage. */
function usage(): string {
  const source = readFileSync(fileURLToPath(import.meta.url), 'utf8')
  return (/\/\*\*\n([\s\S]*?)\n \*\//.exec(source)?.[1] ?? '').replace(/^ \* ?/gm, '')
}

/** Writes `data` to a file that isn't there yet: a file that is, is never written over. */
function writeNew(path: string, data: Uint8Array): void {
  try { writeFileSync(path, data, { flag: 'wx' }) } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new Asked(`${path} is already there, so nothing was written. Pick a name that is free, or move that file first`)
    throw e
  }
}

/** Makes the notebook `note` was asked for, and returns what it wrote. */
export async function note(argv: string[]): Promise<{ notebook: string; device: string; pages: { image: string; as: Where; place: Placing }[] }> {
  let parsed
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { out: { type: 'string' }, device: { type: 'string' }, like: { type: 'string' }, as: { type: 'string' }, at: { type: 'string' }, place: { type: 'string' } } })
  } catch (e) { throw new Asked((e as Error).message) }
  const { values, positionals: images } = parsed
  if (!images.length) throw new Asked('give at least one image')
  if (!values.out) throw new Asked('--out <name.note> says where the notebook goes')
  if (!values.out.endsWith('.note')) throw new Asked('--out must end in .note: the device only opens notebooks with that ending')
  if (values.as !== undefined && !(WHERES as readonly string[]).includes(values.as)) throw new Asked(`--as: no "${values.as}". Use ${WHERES.join(', ')}`)
  const at = values.at ?? values.place ?? 'top' // --place is --at's old name
  if (!(PLACINGS as readonly string[]).includes(at)) throw new Asked(`--at: no "${at}". Use ${PLACINGS.join(', ')}`)
  if (values.like && values.device) throw new Asked('--device or --like, not both')
  const name = values.device ?? 'nomad'
  if (!values.like && !Object.hasOwn(PATTERNS, name)) throw new Asked(`--device: no "${name}". Use ${Object.keys(PATTERNS).join(', ')}, or --like <a notebook from your device>`)
  const pattern = values.like ? patternFrom(readFileSync(values.like), basename(values.like)) : PATTERNS[name]
  const [where, placing] = [whereFor(values.as, pattern), at as Placing]
  const pages: NewPage[] = []
  for (const image of images) pages.push(await pageOf(image, pattern, placing, where))
  writeNew(values.out, writeNotebook(pages, { pattern }))
  return { notebook: values.out, device: pattern.name, pages: images.map((image) => ({ image, as: where, place: placing })) }
}

export interface AddReport {
  notebook: string
  added: { image: string; page: number; as: Where; place: Placing }[]
  /** How many pages the notebook has now. */
  pages: number
  /** The copy of the notebook as it was, when it was changed where it is. */
  backup?: string
  note?: string
}

/** Adds the images `add` was asked to, each on a new page of the notebook, and returns what it did. */
export async function add(argv: string[], now = new Date()): Promise<AddReport> {
  let parsed
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { to: { type: 'string' }, after: { type: 'string' }, out: { type: 'string' }, backups: { type: 'string' }, as: { type: 'string' }, at: { type: 'string' }, place: { type: 'string' } } })
  } catch (e) { throw new Asked((e as Error).message) }
  const { values, positionals: images } = parsed
  if (!images.length) throw new Asked('give at least one image')
  if (!values.to) throw new Asked('--to <notebook.note> says which notebook to add to')
  if (values.out && !values.out.endsWith('.note')) throw new Asked('--out must end in .note: the device only opens notebooks with that ending')
  if (values.after !== undefined && !/^\d+$/.test(values.after)) throw new Asked(`--after: "${values.after}" is not a page number`)
  if (values.as !== undefined && !(WHERES as readonly string[]).includes(values.as)) throw new Asked(`--as: no "${values.as}". Use ${WHERES.join(', ')}`)
  const at = values.at ?? values.place ?? 'top' // --place is --at's old name
  if (!(PLACINGS as readonly string[]).includes(at)) throw new Asked(`--at: no "${at}". Use ${PLACINGS.join(', ')}`)
  const placing = at as Placing
  let where: Where = 'layer'
  if (values.out && resolve(values.out) === resolve(values.to)) throw new Asked('--out is the notebook itself. To change it where it is, leave --out out: that keeps a copy of it as it was')
  const [before, was] = [readFileSync(values.to), statSync(values.to)]
  let result
  try {
    const screen = parse(before)
    where = whereFor(values.as, patternFrom(before, basename(values.to)))
    const pages: NewPage[] = []
    for (const image of images) pages.push(await pageOf(image, screen, placing, where))
    result = addPages(before, pages, { after: values.after === undefined ? undefined : Number(values.after), now })
  } catch (e) {
    if (e instanceof Asked || e instanceof Wrong) throw e
    throw new Asked(`${basename(values.to)}: ${(e as Error).message}`)
  }
  const report: AddReport = {
    notebook: values.out ?? values.to,
    added: images.map((image, i) => ({ image, page: result.pages[i], as: where, place: placing })),
    pages: parse(result.file).pages.length,
  }
  if (values.out) writeNew(values.out, result.file)
  else {
    // Keep the notebook as it was, somewhere the device doesn't sync, before changing it where it is.
    const folder = values.backups ?? join(homedir(), '.freehand', 'backups')
    const p = (n: number): string => String(n).padStart(2, '0')
    const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`
    mkdirSync(folder, { recursive: true })
    // A copy is never written over: a second add in the same second gets a name of its own.
    for (let n = 1; !report.backup; n++) {
      const name = join(folder, `${basename(values.to, '.note')} ${stamp}${n > 1 ? ` (${n})` : ''}.note`)
      try { writeFileSync(name, before, { flag: 'wx' }); report.backup = name } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || n >= 100) throw e
      }
    }
    const is = statSync(values.to)
    if (is.mtimeMs !== was.mtimeMs || is.size !== was.size) throw new Asked(`${basename(values.to)} changed while this was working, so nothing was added. Sync, and try again`)
    writeFileSync(values.to, result.file) // over the same file, so a drive keeps its history of it
  }
  if (result.note) report.note = result.note
  return report
}

if (import.meta.main) {
  const [command, ...rest] = process.argv.slice(2)
  try {
    if (command === 'inspect' && rest.length === 1 && !rest[0].startsWith('-')) {
      try { console.log(JSON.stringify(inspect(readFileSync(rest[0])), null, 2)) } catch (e) { throw new Asked(`${basename(rest[0])}: ${(e as Error).message}`) }
    } else if ((command === 'note' || command === 'add') && rest.length && rest[0] !== '-h' && rest[0] !== '--help') {
      console.log(JSON.stringify(await (command === 'note' ? note(rest) : add(rest)), null, 2))
    } else {
      console.log(usage())
      process.exit(!command || command === '-h' || command === '--help' || rest[0] === '-h' || rest[0] === '--help' ? 0 : 2)
    }
  } catch (e) {
    if (!(e instanceof Asked)) throw e
    console.error(`freehand supernote ${command}: ${e.message}`)
    process.exit(2)
  }
}
