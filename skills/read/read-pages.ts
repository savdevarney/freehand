#!/usr/bin/env node
/**
 * Track an e-ink device's notebooks page by page: what's new, what changed, and what's left to read.
 *
 *   node skills/read/read-pages.ts scan [<file.note | folder>...] [--out <dir>] [--since YYYY-MM-DD] [--no-template]
 *   node skills/read/read-pages.ts status [<notebook>]
 *   node skills/read/read-pages.ts set <notebook> <page>... <status>
 *                                  each with [--state <dir>] [--config <file>] [--json]
 *
 * With nothing named, `scan` reads every notebook in your config's `notebooks:` folders
 * (~/.freehand/config.yml, which `freehand init` writes, or --config). A folder named is read the
 * same way: its notebooks, and its subfolders'.
 *
 * `--state` is a folder you keep, for example in your notes repo. By default it is your config's
 * `on.pages.state` (~/.freehand/pages unless you changed it), the one `freehand watch` keeps, so a
 * scan by hand and the watcher agree on what has been read. It holds one small JSON file per
 * notebook with each page's id, creation date, a fingerprint of its ink and its status, and nothing
 * about what the page says, so it's safe to commit. The pictures and the e-ink device's handwriting
 * recognition are only ever written to `--out`, a scratch folder (by default a new temporary one),
 * for your AI to read and then delete.
 *
 * `scan` records every page and draws each page still waiting to be read, new or changed, as
 * `<out>/<notebook>/p<page>.png`, with `p<page>.json` beside it: what the e-ink device knows about
 * the page (keywords and where each was put, the headings marked on it, each with its own picture
 * `p<page>-h<n>.png`, the links made on it and where each goes, and the device's handwriting
 * recognition). At a terminal it prints a line for each notebook and where the pictures are. Piped,
 * or with --json, it prints JSON: every notebook, its counts, and the pages waiting. `--no-template`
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
 * On a reMarkable, `notebooks:` names the desktop app's folder. Its notebooks are found there by the
 * names the tablet shows, with their folders. The folder is read and never written.
 *
 * A page is a page number or a page id. A .mark (marks on a PDF) is not a notebook: use
 * skills/apply/read-marks.ts for those.
 */
import { existsSync, mkdtempSync, readdirSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { readArgs, UsageError } from '../../src/args.ts'
import { notesOf, runCommand } from '../../src/command.ts'
import type { Device, ListedDocument } from '../../src/devices/device.ts'
import { deviceNamed } from '../../src/devices/index.ts'
import { Problem, Store, scan, setStatus, status } from '../../src/ink/pages.ts'
import { wantsJson } from '../../src/output.ts'
import { wantedFile } from '../../src/watch.ts'
import { DEFAULT_CONFIG, readConfig } from '../../cli/config.ts'
import { expand, tabletIn } from '../../cli/place.ts'

/** Every notebook in a folder and its subfolders, in order; a file named is itself. */
export function notebooksIn(at: string, exclude: readonly string[] = [], device: Device = deviceNamed()): string[] {
  if (!existsSync(at)) throw new Problem(`nothing at ${at}`)
  if (!statSync(at).isDirectory()) return [at]
  return readdirSync(at, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).flatMap((e) => {
    if (e.isDirectory()) return notebooksIn(join(at, e.name), exclude, device)
    return device.marksOf(e.name) === null && wantedFile(e.name, exclude, device) ? [join(at, e.name)] : []
  })
}

/**
 * The notebooks in a folder, for a device whose documents are not its files (a reMarkable's, which
 * the device lists by the names the person sees). The folder is read, never written.
 */
export function listedNotebooks(at: string, exclude: readonly string[], device: Device, warn: (line: string) => void = console.error): ListedDocument[] {
  if (!existsSync(at)) throw new Problem(`nothing at ${at}`)
  if (!statSync(at).isDirectory()) throw new Problem(`${at} is a file: a ${device.name}'s notebooks are found in a folder (its desktop app's)`)
  return (device.reader.list?.(at, warn) ?? []).filter((d) => d.kind === 'notebook' && !exclude.includes(d.name.toLowerCase()))
}

export function main(argv: string[], log: (line: string) => void = console.log, say: (line: string) => void = console.error): number {
  const given = readArgs(argv, { valued: ['--state', '--config', '--out', '--since'], flags: ['--no-template', '--json'] })
  if (!argv.length || given.has('--help')) { log(notesOf(import.meta.url)); return 0 }
  const stateFlag = given.opt('--state'), configFlag = given.opt('--config')
  const out = given.opt('--out'), since = given.opt('--since')
  const template = !given.has('--no-template')
  const json = wantsJson(argv)
  // The config is only read when something has to come from it: the state folder, or the notebooks.
  const configFile = configFlag ? expand(configFlag) : DEFAULT_CONFIG
  let read: ReturnType<typeof readConfig> | null | undefined
  const config = (): ReturnType<typeof readConfig> | null => (read === undefined ? (read = configFlag || existsSync(configFile) ? readConfig(configFile) : null) : read)
  const store = new Store(stateFlag ? expand(stateFlag) : config()?.pages.state ?? join(homedir(), '.freehand', 'pages'))
  const [command, ...rest] = given.rest
  if (command === 'scan') {
    const from = rest.length ? rest : config()?.notebooks ?? []
    if (!from.length) throw new Problem(`name a notebook or a folder to scan, or run \`freehand init\` to write ${DEFAULT_CONFIG} with your notebooks: in it`)
    const device = deviceNamed(tabletIn(config()?.settings))
    const files = from.flatMap((f): (string | ListedDocument)[] => (device.reader.list ? listedNotebooks(f, config()?.exclude ?? [], device, say) : notebooksIn(f, config()?.exclude, device)))
    if (!files.length) throw new Problem(`no notebooks in ${from.join(', ')}`)
    const folder = out ?? mkdtempSync(join(tmpdir(), 'freehand-pages-'))
    const notebooks = scan(store, device, files, folder, since, say, template) // it says a line for each notebook
    if (json) log(JSON.stringify({ out: folder, notebooks }, null, 2))
    else if (notebooks.some((n) => n.waiting.length)) say(`The pages waiting are drawn in ${folder}. They're handwriting: delete the folder once they're read.`)
  } else if (command === 'status') {
    for (const line of status(store, rest[0])) log(line)
  } else if (command === 'set' && rest.length >= 3) {
    for (const line of setStatus(store, rest[0]!, rest.slice(1, -1), rest.at(-1)!)) log(line)
  } else {
    throw new UsageError(command ? `pages has scan, status and set${command === 'set' ? ': set takes a notebook, its pages and a status' : `, not "${command}"`}` : 'say what to do: scan, status or set')
  }
  return 0
}

if (import.meta.main) await runCommand('pages', () => main(process.argv.slice(2)), [Problem])
