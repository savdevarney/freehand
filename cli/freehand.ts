#!/usr/bin/env node
/**
 * freehand: one command for every piece that runs on your computer or in CI. Each subcommand is
 * one of Freehand's existing scripts, run as it is, with your arguments passed straight through,
 * so `freehand marks proof.pdf --out x` is exactly `node skills/apply/read-marks.ts proof.pdf --out x`.
 * The scripts keep their own usage notes; `freehand <command> --help` shows them.
 *
 *   freehand                     list the commands
 *   freehand <command> [args]    run one
 *
 * Every command runs on Node alone: installing Freehand is all a command needs.
 */
import { spawn } from 'node:child_process'
import { constants } from 'node:os'
import { readFileSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runnable, source } from '../src/where.ts'

interface Command { script: string; about: string; group: Group }

/** What a command is for. `freehand` lists them under these, in this order. */
export const GROUPS = {
  send: 'Send to paper',
  back: 'Bring it back',
  going: 'Keep it going',
  setup: 'Set up',
  device: "A device's own files",
  ci: 'For CI',
} as const
type Group = keyof typeof GROUPS

/** Every command, in the order a person meets them: send, read back, keep going, then setup. */
export const COMMANDS: Record<string, Command> = {
  send: { group: 'send', script: 'cli/send.ts', about: "a markdown file, a web address or this repo's paper.yml to the e-ink device, in one step" },
  render: { group: 'send', script: 'skills/send/render.ts', about: 'what send runs for a file: markdown to a PDF with its record, every option yours' },
  clip: { group: 'send', script: 'skills/send/clip.ts', about: 'what send runs for a web address: an article to clean markdown, ready for render' },
  paper: { group: 'send', script: 'skills/send/send-to-paper.ts', about: "what send runs in a repo: its paper.yml, listed (--plan) or rendered (--out), as CI does" },
  marks: { group: 'back', script: 'skills/apply/read-marks.ts', about: 'the marks on a PDF, each marked page drawn with its ink, or every marked PDF and what changed (scan)' },
  pages: { group: 'back', script: 'skills/read/read-pages.ts', about: "notebook pages: what's new, changed and left to read, drawn for your AI" },
  watch: { group: 'going', script: 'cli/watch.ts', about: 'watch the synced folders on this computer, and run a command when pages arrive' },
  init: { group: 'setup', script: 'cli/init.ts', about: 'start local: write the config for watch, and send a test page' },
  skills: { group: 'setup', script: 'cli/skills.ts', about: "give your AI agent Freehand's skills, by linking them into its skills folder" },
  'add-repo': { group: 'setup', script: 'skills/setup/add-repo.ts', about: 'add Send to paper to a repo checkout' },
  'check-settings': { group: 'setup', script: 'skills/setup/check-settings.ts', about: 'check a freehand settings.json before it goes into Drive' },
  supernote: { group: 'device', script: 'src/devices/supernote/cli.ts', about: 'Supernote files: see how one is stored (inspect), make a notebook with your images in it (note), or add an image to a notebook you have (add)' },
  fetch: { group: 'ci', script: 'skills/read/fetch-notebooks.ts', about: 'download the notebooks that changed in Google Drive' },
}

export function usage(): string {
  const width = Math.max(...Object.keys(COMMANDS).map((c) => c.length))
  const lines = ['usage: freehand <command> [args]']
  for (const [group, heading] of Object.entries(GROUPS)) {
    lines.push('', `${heading}:`, ...Object.entries(COMMANDS).filter(([, c]) => c.group === group).map(([name, c]) => `  ${name.padEnd(width)}  ${c.about}`))
  }
  return [...lines, '', 'freehand <command> --help says how to use one.'].join('\n')
}

/** A command's own notes: the comment its script opens with. `freehand <command> --help` prints them, and runs nothing. */
export function help(name: string): string {
  const notes = /\/\*\*\n([\s\S]*?)\n \*\//.exec(readFileSync(source(COMMANDS[name].script), 'utf8'))?.[1] ?? ''
  return notes.replace(/^ \* ?/gm, '').replaceAll(`node ${COMMANDS[name].script}`, `freehand ${name}`)
}

/** The program and arguments a command runs as. */
export function invocation(name: string, args: readonly string[]): [string, string[]] {
  return [process.execPath, [runnable(COMMANDS[name].script), ...args]]
}

/**
 * Runs the child and resolves with the code this process should exit with: the child's own, or
 * 128 + the signal that ended it (the usual shell way; 130 is Ctrl-C, 143 is SIGTERM).
 * SIGINT and SIGTERM sent to this process go on to the child, which decides how to stop.
 * (Ctrl-C at a terminal reaches the child too, since it shares our process group: it sees the
 * signal twice, which is why `freehand watch` ignores a repeat that follows at once.)
 */
export function runChild(program: string, argv: readonly string[], name: string): Promise<number> {
  return new Promise((done) => {
    const child = spawn(program, argv, { stdio: 'inherit' })
    const forward = (sig: NodeJS.Signals) => (): void => { child.kill(sig) }
    const handlers = (['SIGINT', 'SIGTERM'] as const).map((sig) => [sig, forward(sig)] as const)
    for (const [sig, handler] of handlers) process.on(sig, handler)
    const end = (code: number): void => {
      for (const [sig, handler] of handlers) process.off(sig, handler)
      done(code)
    }
    child.on('error', (e) => { console.error(`freehand ${name}: ${e.message}`); end(1) })
    child.on('close', (code, sig) => end(code ?? (sig ? 128 + (constants.signals[sig] ?? 0) : 1)))
  })
}

async function main(): Promise<void> {
  const [name, ...args] = process.argv.slice(2)
  if (name === '--version') { console.log((JSON.parse(readFileSync(source('package.json'), 'utf8')) as { version: string }).version); return }
  if (!name || name === 'help' || name === '--help' || name === '-h') { console.log(usage()); return }
  if (!(name in COMMANDS)) { console.error(`freehand: no command "${name}"\n\n${usage()}`); process.exit(2) }
  if (args.includes('--help') || args.includes('-h')) { console.log(help(name)); return }
  const [program, argv] = invocation(name, args)
  process.exit(await runChild(program, argv, name))
}

// Through `npm link` this file is reached by a symlink, so compare real paths.
if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(resolve(process.argv[1]))) await main()
