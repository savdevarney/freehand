#!/usr/bin/env node
/**
 * freehand send: one thing to the e-ink device, whatever it starts as. It works out the title, the
 * source and the version, and reads where your drive is from the config `freehand init` wrote.
 *
 *   freehand send <file.md> [--copy] [--title <title>] [--page <words>] [--folder <path>] [--round <n>]
 *   freehand send <file.md> --doc <the Google Doc's link>
 *   freehand send <web address> [--html <saved page.html>] [--page <words>] [--folder <path>]
 *   freehand send [--plan]        in a repo with a paper.yml: send what it has due, or list it
 *
 *   --drive <path>   the top of your synced drive. Default: `drive:` in ~/.freehand/config.yml
 *   --config <file>  another config to read the drive from
 *   --out <dir>      with no synced drive: leave the PDF, its record and snapshot in this folder
 *   --json           print the record as JSON (it always is when the output is piped)
 *
 * A markdown file goes as a proof: one round of edits, ending in a Done page. Send it again and it
 * is the next round. --copy makes it a reading copy instead: one name, rewritten in place, with
 * --folder to say where under the documents folder. The title is --title, else the file's first
 * heading, else its name. In a git repo, a file with nothing uncommitted is recorded by its commit,
 * so its edits can come back as a pull request (or straight to main, when there's no remote);
 * any other file is recorded by its path and the day.
 *
 * --doc is for a Google Doc downloaded as markdown (in Docs: File, Download, Markdown): the record
 * names the Doc, so the marks go back to it. The title is the file's name.
 *
 * A web address is clipped (the article, without the ads) and sent as a reading copy on the
 * article page, in the articles folder. A page behind a bot check or a paywall is not sent: save
 * it from your own browser and give that file with --html. To check a clip before it goes, run
 * `freehand clip` and `freehand render` yourself.
 *
 * `render`, `clip` and `paper` are the commands underneath, each with every option, for CI and
 * for anything this doesn't cover.
 */
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { docId, type SentRecord } from '../src/core.ts'
import { wantsJson } from '../src/output.ts'
import { slugOf } from '../skills/setup/add-repo.ts'
import { DEFAULT_CONFIG, readDrive } from './config.ts'
import { invocation } from './freehand.ts'
import { expand, localFolders, settingsFile } from './place.ts'

/** Options that take a value, so the value is never mistaken for the thing to send. */
const VALUED = ['--title', '--page', '--folder', '--round', '--doc', '--html', '--drive', '--config', '--out', '--mode', '--date', '--images', '--revision', '--settings']

export class SendProblem extends Error {
  readonly code: number
  constructor(message: string, code = 2) {
    super(message)
    this.code = code
  }
}

/** This file's own opening comment, as its usage. */
function usage(): string {
  const source = readFileSync(fileURLToPath(import.meta.url), 'utf8')
  return (/\/\*\*\n([\s\S]*?)\n \*\//.exec(source)?.[1] ?? '').replace(/^ \* ?/gm, '')
}

/** A file's title: its first heading, past any frontmatter, else its name without the ending. */
export function titleOf(file: string, markdown: string): string {
  const body = markdown.replace(/^---\n[\s\S]*?\n---\n/, '')
  const heading = /^#\s+(.+?)\s*#*\s*$/m.exec(body)?.[1]
  return heading?.replace(/[*_`]/g, '').trim() || basename(file).replace(/\.(md|markdown)$/i, '')
}

/** How a markdown file is recorded: by its commit when git has it exactly as it is, else by its path. */
export interface Recorded { label: string; version: string; ref: Record<string, string>; note?: string }

export function recordedAs(file: string, mode: 'proof' | 'copy', date: string): Recorded {
  const path = resolve(file)
  const plain: Recorded = { label: basename(path), version: date, ref: { kind: 'file', path } }
  const git = (args: string[], cwd: string): string => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  let root: string
  try { root = git(['rev-parse', '--show-toplevel'], dirname(path)) } catch { return plain }
  const inRepo = relative(root, path)
  try {
    git(['ls-files', '--error-unmatch', '--', inRepo], root)
    if (git(['status', '--porcelain', '--', inRepo], root)) return { ...plain, note: `${basename(path)} has changes that aren't committed, so it's recorded as a file, not a commit.` }
    const commit = git(['rev-parse', 'HEAD'], root)
    let slug = basename(root), remote = false
    try { slug = slugOf(git(['remote', 'get-url', 'origin'], root)); remote = true } catch { /* no GitHub remote: the folder's name will do */ }
    return {
      label: `${slug.split('/').pop()}: ${inRepo}`, version: `commit ${commit.slice(0, 7)}`,
      ref: { kind: 'git', repo: slug, path: inRepo, commit, ...(mode === 'proof' ? { edits: remote ? 'pull-request' : 'main' } : {}) },
    }
  } catch {
    return plain // in a repo, but git doesn't have this file
  }
}

/** Runs one freehand command, its stderr shown as it goes, and its stdout kept (or shown too, with `show`). */
function run(name: string, args: readonly string[], show = false): Promise<{ code: number; stdout: string }> {
  const [program, argv] = invocation(name, args)
  return new Promise((done) => {
    const child = spawn(program, argv, { stdio: ['ignore', show ? 'inherit' : 'pipe', 'inherit'] })
    let stdout = ''
    child.stdout?.on('data', (d: Buffer) => { stdout += d.toString() })
    child.on('error', (e) => done({ code: 1, stdout: e.message }))
    child.on('close', (code) => done({ code: code ?? 1, stdout }))
  })
}

const lastJson = <T>(stdout: string): T | null => {
  const line = stdout.trim().split('\n').at(-1) ?? ''
  try { return JSON.parse(line) as T } catch { return null }
}

/** One line on what was sent. */
export function sentLine(r: Pick<SentRecord, 'title' | 'mode' | 'round' | 'pages'>, where: string | null): string {
  const what = r.mode === 'proof' ? `proof ${r.round}` : 'a reading copy'
  const pages = `${r.pages} page${r.pages === 1 ? '' : 's'}`
  return where ? `Made "${r.title}" as ${what} (${pages}) in ${where}.` : `Sent "${r.title}" as ${what} (${pages}). It's on the device after its next sync.`
}

interface Clip { markdown: string; title: string; site: string; url: string; words: number; images: number; looks_truncated: boolean; notes: string[]; blocked?: boolean; reason?: string }

export async function main(argv: string[], say: (line: string) => void = (l) => console.error(l), print: (line: string) => void = (l) => console.log(l)): Promise<number> {
  if (argv.includes('--help') || argv.includes('-h')) { print(usage()); return 0 }
  const opt = (name: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined }
  const what = argv.find((a, i) => !a.startsWith('--') && !(i > 0 && VALUED.includes(argv[i - 1])))
  const out = opt('--out')
  const place = (): { drive: string; settings: string | null } => {
    if (opt('--drive')) return { drive: expand(opt('--drive')!), settings: opt('--settings') ? expand(opt('--settings')!) : null }
    let found
    try { found = readDrive(opt('--config') ? expand(opt('--config')!) : DEFAULT_CONFIG) } catch (e) { throw new SendProblem(`${(e as Error).message}, or leave the files in a folder with --out <dir>`) }
    return opt('--settings') ? { ...found, settings: expand(opt('--settings')!) } : found
  }
  const placing = (at: { drive: string; settings: string | null }): string[] => ['--place', at.drive, ...(at.settings ? ['--settings', at.settings] : [])]
  const passed = (...names: string[]): string[] => names.flatMap((n) => (opt(n) !== undefined ? [n, opt(n)!] : []))

  // Nothing named: this repo's paper.yml.
  if (!what) {
    if (!existsSync('paper.yml')) throw new SendProblem("name a markdown file or a web address, or run it in a repo with a paper.yml. `freehand send --help` says more.")
    const plan = argv.includes('--plan')
    let at: { drive: string; settings: string | null } | null = null
    try { at = place() } catch (e) { if (!plan) throw e }
    return (await run('paper', [...(at ? placing(at) : []), ...(plan ? ['--plan'] : [])], true)).code
  }

  const to = out ? null : place()
  if (to && !existsSync(to.settings ?? settingsFile(to.drive))) {
    throw new SendProblem(`${to.drive} has no freehand/settings.json, which says where the device's folders are. Run \`freehand init --drive "${to.drive}"\` to write one, or leave the files in a folder with --out <dir>`)
  }
  const date = opt('--date') ?? new Intl.DateTimeFormat('en-CA', { timeZone: to ? timeZoneOf(to) : undefined }).format(new Date())
  const where = out ? ['--out', resolve(out)] : placing(to!)
  let args: string[]
  let extra = ''
  let work: string | null = null

  if (/^https?:\/\//.test(what)) {
    work = mkdtempSync(join(tmpdir(), 'freehand-send-'))
    const clipped = await run('clip', [what, '--out', work, '--date', date, ...passed('--html')])
    const clip = lastJson<Clip>(clipped.stdout)
    const saved = `Save the page from your own browser (in Chrome: Save Page As, Webpage, HTML Only) and run: freehand send ${what} --html <that file>`
    if (clip?.blocked) { rmSync(work, { recursive: true, force: true }); throw new SendProblem(`${clip.reason}, so nothing was sent. ${saved}`, 3) }
    if (clipped.code !== 0 || !clip) { rmSync(work, { recursive: true, force: true }); throw new SendProblem(`the page could not be clipped, so nothing was sent.${clipped.stdout.trim() ? `\n${clipped.stdout.trim()}` : ''}`, clipped.code || 1) }
    if (clip.looks_truncated && !opt('--html')) { rmSync(work, { recursive: true, force: true }); throw new SendProblem(`the page looks cut short, by a paywall or a sign-in box, so nothing was sent. ${saved}`, 3) }
    for (const n of clip.notes ?? []) say(`clip: ${n}`)
    extra = ` ${clip.words.toLocaleString('en-US')} words, ${clip.images} image${clip.images === 1 ? '' : 's'}.`
    args = [clip.markdown, '--mode', 'copy', '--title', opt('--title') ?? clip.title, '--source', `${clip.site}: ${clip.title}`, '--version', `clipped ${date}`,
      '--source-ref', JSON.stringify({ kind: 'web', url: clip.url, retrieved: date }), '--page', opt('--page') ?? 'article', '--date', date,
      ...where, ...(out ? [] : ['--folder', opt('--folder') ?? 'articles'])]
  } else {
    if (!existsSync(what)) throw new SendProblem(`no file at ${what}`)
    if (!/\.(md|markdown)$/i.test(what)) throw new SendProblem(`${basename(what)} isn't markdown. freehand send takes a markdown file or a web address.`)
    const mode = argv.includes('--copy') || opt('--mode') === 'copy' ? 'copy' : 'proof'
    const common = ['--mode', mode, '--date', date, ...passed('--page', '--round', '--images'), ...where, ...(out ? [] : passed('--folder'))]
    const doc = opt('--doc')
    if (doc !== undefined) {
      if (!docId(doc)) throw new SendProblem(`--doc takes a Google Doc's link or ID, not "${doc}"`)
      args = [what, '--doc', doc, ...passed('--title', '--revision'), ...common]
    } else {
      const as = recordedAs(what, mode, date)
      if (as.note) say(as.note)
      args = [what, '--title', opt('--title') ?? titleOf(what, readFileSync(what, 'utf8')), '--source', as.label, '--version', as.version, '--source-ref', JSON.stringify(as.ref), ...common]
    }
  }

  try {
    const r = await run('render', args)
    const record = lastJson<SentRecord>(r.stdout)
    if (!record) { if (r.stdout.trim()) say(r.stdout.trim()); return r.code || 1 }
    say(sentLine(record, out ? resolve(out) : null) + extra)
    if (wantsJson(argv)) print(JSON.stringify(record))
    return r.code
  } finally {
    if (work) rmSync(work, { recursive: true, force: true })
  }
}

function timeZoneOf(at: { drive: string; settings: string | null }): string | undefined {
  try { return localFolders(at.drive, at.settings ?? undefined).timeZone } catch { return undefined } // render says what's wrong with the settings
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try { process.exit(await main(process.argv.slice(2))) } catch (e) {
    if (!(e instanceof SendProblem)) throw e
    console.error(`freehand send: ${e.message}`)
    process.exit(e.code)
  }
}
