#!/usr/bin/env node
/**
 * Track an e-ink device's notebooks page by page: what's new, what changed, and what's left to read.
 *
 *   node skills/read/read-pages.ts --state <dir> scan <file.note>... [--out <dir>] [--since YYYY-MM-DD] [--no-template]
 *   node skills/read/read-pages.ts --state <dir> status [<notebook>]
 *   node skills/read/read-pages.ts --state <dir> set <notebook> <page>... <status>
 *
 * `--state` is a folder you keep, for example in your notes repo. It holds one small JSON file per
 * notebook with each page's id, creation date, a fingerprint of its ink and its status, and nothing
 * about what the page says, so it's safe to commit. The pictures and the e-ink device's handwriting
 * recognition are only ever written to `--out`, a scratch folder (by default a new temporary one),
 * for your AI to read and then delete.
 *
 * `scan` records every page and draws each page still waiting to be read, new or changed, as
 * `<out>/<notebook>/p<page>.png`, with `p<page>.json` beside it: what the e-ink device knows about
 * the page (keywords and where each was put, the headings marked on it, each with its own picture
 * `p<page>-h<n>.png`, the links made on it and where each goes, and the device's handwriting
 * recognition). It prints JSON: every notebook, its counts, and the pages waiting. `--no-template`
 * draws the ink alone, without the page's ruled lines or other template.
 *
 * A notebook renamed on the e-ink device keeps its state, pages read and all: the device's own id
 * for it is the same, and the file it was is gone. A copy of a notebook starts new.
 *
 * Statuses: unparsed (never read) -> parsed (transcribed) -> processed (filed into your notes).
 * A page whose ink, keywords or titles change after it was read becomes `changed`, so it is read
 * again. `blank` pages need nothing. `removed` pages were deleted on the e-ink device. `archived` and
 * `skipped` are set aside on purpose; `--since` skips pages created before a date, for a first
 * scan of an old notebook.
 *
 * A page is a page number or a page id. A .mark (marks on a PDF) is not a notebook: use
 * skills/apply/read-marks.ts for those.
 */
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { readerFor } from '../../src/devices/index.ts'
import { Problem, Store, scan, setStatus, status } from '../../src/ink/pages.ts'

/** This file's own opening comment, as its usage. */
function usage(): string {
  const source = readFileSync(fileURLToPath(import.meta.url), 'utf8')
  return (/\/\*\*\n([\s\S]*?)\n \*\//.exec(source)?.[1] ?? '').replace(/^ \* ?/gm, '')
}

function main(argv: string[]): void {
  let args = argv
  const option = (name: string): string | undefined => {
    const at = args.indexOf(name)
    if (at < 0 || at + 1 >= args.length) return undefined
    const value = args[at + 1]
    args = [...args.slice(0, at), ...args.slice(at + 2)]
    return value
  }
  const state = option('--state')
  if (state === undefined) {
    console.log(usage())
    process.exit(!argv.length || argv[0] === '-h' || argv[0] === '--help' ? 0 : 1)
  }
  const store = new Store(state)
  const out = option('--out'), since = option('--since')
  const template = !args.includes('--no-template')
  args = args.filter((a) => a !== '--no-template')
  const [command, ...rest] = args
  if (command === 'scan' && rest.length) {
    const folder = out ?? mkdtempSync(join(tmpdir(), 'freehand-pages-'))
    console.log(JSON.stringify({ out: folder, notebooks: scan(store, readerFor(rest[0]), rest, folder, since, undefined, template) }, null, 2))
  } else if (command === 'status') {
    for (const line of status(store, rest[0])) console.log(line)
  } else if (command === 'set' && rest.length >= 3) {
    for (const line of setStatus(store, rest[0], rest.slice(1, -1), rest.at(-1) as string)) console.log(line)
  } else {
    console.log(usage())
    process.exit(1)
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try { main(process.argv.slice(2)) } catch (e) {
    if (!(e instanceof Problem)) throw e
    console.error(e.message)
    process.exit(1)
  }
}
