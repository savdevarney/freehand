#!/usr/bin/env node
/**
 * Supernote files: see how one is stored, or make a notebook with your images in it.
 *
 *   node src/devices/supernote/cli.ts inspect <file.note | file.pdf.mark>
 *   node src/devices/supernote/cli.ts note <image>... --out <name.note> [--device nomad|manta|a6x] [--like <file.note>]
 *                                          [--as template|ink|layer] [--place top|middle|fill]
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
 * a new file, and never changes a notebook the device wrote.
 *
 *   --device  which Supernote the notebook is for (default nomad). --like <file.note> takes the
 *             pattern from a notebook your own device wrote instead: the surest match.
 *   --as      where the image goes. `template` (default): under everything, as the page's template,
 *             so the eraser never touches it. `ink`: on the main layer, as if drawn there.
 *             `layer`: on a layer of its own, under the main layer.
 *   --place   `top` (default): at the top of the page, with room to write under it. `middle`, or
 *             `fill`: over the whole page.
 *
 * It prints the notebook's path, and each page's image and where it went.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { PLACINGS, imagePage, type Placing } from './image.ts'
import { inspect } from './notebook.ts'
import { PATTERNS, patternFrom, writeNotebook, type NewPage, type Where } from './write.ts'

const WHERES: readonly Where[] = ['template', 'ink', 'layer']

/** Thrown for a mistake in what was asked: printed, and the command exits 2. */
class Asked extends Error {}

/** This file's own opening comment, as its usage. */
function usage(): string {
  const source = readFileSync(fileURLToPath(import.meta.url), 'utf8')
  return (/\/\*\*\n([\s\S]*?)\n \*\//.exec(source)?.[1] ?? '').replace(/^ \* ?/gm, '')
}

/** Makes the notebook `note` was asked for, and returns what it wrote. */
export async function note(argv: string[]): Promise<{ notebook: string; device: string; pages: { image: string; as: Where; place: Placing }[] }> {
  let parsed
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { out: { type: 'string' }, device: { type: 'string' }, like: { type: 'string' }, as: { type: 'string', default: 'template' }, place: { type: 'string', default: 'top' } } })
  } catch (e) { throw new Asked((e as Error).message) }
  const { values, positionals: images } = parsed
  if (!images.length) throw new Asked('give at least one image')
  if (!values.out) throw new Asked('--out <name.note> says where the notebook goes')
  if (!values.out.endsWith('.note')) throw new Asked('--out must end in .note: the device only opens notebooks with that ending')
  if (!(WHERES as readonly string[]).includes(values.as)) throw new Asked(`--as: no "${values.as}". Use ${WHERES.join(', ')}`)
  if (!(PLACINGS as readonly string[]).includes(values.place)) throw new Asked(`--place: no "${values.place}". Use ${PLACINGS.join(', ')}`)
  if (values.like && values.device) throw new Asked('--device or --like, not both')
  const name = values.device ?? 'nomad'
  if (!values.like && !Object.hasOwn(PATTERNS, name)) throw new Asked(`--device: no "${name}". Use ${Object.keys(PATTERNS).join(', ')}, or --like <a notebook from your device>`)
  const pattern = values.like ? patternFrom(readFileSync(values.like), basename(values.like)) : PATTERNS[name]
  const [where, placing] = [values.as as Where, values.place as Placing]
  const pages: NewPage[] = []
  for (const image of images) {
    let picture
    try { picture = await imagePage(readFileSync(image), pattern, placing) } catch (e) { throw new Asked(`${basename(image)}: ${(e as Error).message}`) }
    pages.push({ picture, where })
  }
  writeFileSync(values.out, writeNotebook(pages, { pattern }))
  return { notebook: values.out, device: pattern.name, pages: images.map((image) => ({ image, as: where, place: placing })) }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [command, ...rest] = process.argv.slice(2)
  try {
    if (command === 'inspect' && rest.length === 1 && !rest[0].startsWith('-')) {
      try { console.log(JSON.stringify(inspect(readFileSync(rest[0])), null, 2)) } catch (e) { throw new Asked(`${basename(rest[0])}: ${(e as Error).message}`) }
    } else if (command === 'note' && rest.length && rest[0] !== '-h' && rest[0] !== '--help') {
      console.log(JSON.stringify(await note(rest), null, 2))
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
