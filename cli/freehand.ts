#!/usr/bin/env node
/**
 * freehand: one command for every piece that runs on your computer or in CI. Each subcommand is
 * one of Freehand's existing scripts, run as it is, with your arguments passed straight through,
 * so `freehand marks proof.pdf --out x` is exactly `node skills/apply/read-marks.ts proof.pdf --out x`.
 * The scripts keep their own usage notes; `freehand <command> --help` shows them, or run it bare.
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

interface Command { script: string; about: string }

/** Every command, in the order a person meets them: send, read back, then setup. */
export const COMMANDS: Record<string, Command> = {
  render: { script: 'skills/send/render.ts', about: 'a markdown file to a PDF for the e-ink device, with its record' },
  clip: { script: 'skills/send/clip.ts', about: 'a web article to clean markdown, ready for render' },
  paper: { script: 'skills/send/send-to-paper.ts', about: "this repo's paper.yml: what is due (--plan), or render it (--out)" },
  watch: { script: 'cli/watch.ts', about: 'watch the synced folders on this computer, and run a command when pages arrive' },
  fetch: { script: 'skills/read/fetch-notebooks.ts', about: 'download the notebooks that changed in Google Drive' },
  pages: { script: 'skills/read/read-pages.ts', about: "notebook pages: what's new, changed and left to read, drawn for your AI" },
  marks: { script: 'skills/apply/read-marks.ts', about: 'the marks on a PDF, each marked page drawn with its ink, or every marked PDF and what changed (scan)' },
  supernote: { script: 'src/devices/supernote/cli.ts', about: 'Supernote files: see how one is stored (inspect), make a notebook with your images in it (note), or add an image to a notebook you have (add)' },
  skills: { script: 'cli/skills.ts', about: "give your AI agent Freehand's skills, by linking them into its skills folder" },
  init: { script: 'cli/init.ts', about: 'start local: write the config for watch, and send a test page' },
  'add-repo': { script: 'skills/setup/add-repo.ts', about: 'add Send to paper to a repo checkout' },
  'check-settings': { script: 'skills/setup/check-settings.ts', about: 'check a freehand settings.json before it goes into Drive' },
}

export function usage(): string {
  const width = Math.max(...Object.keys(COMMANDS).map((c) => c.length))
  return ['usage: freehand <command> [args]', '', ...Object.entries(COMMANDS).map(([name, c]) => `  ${name.padEnd(width)}  ${c.about}`)].join('\n')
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
  const [program, argv] = invocation(name, args)
  process.exit(await runChild(program, argv, name))
}

// Through `npm link` this file is reached by a symlink, so compare real paths.
if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(resolve(process.argv[1]))) await main()
