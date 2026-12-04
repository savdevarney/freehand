#!/usr/bin/env node
/**
 * freehand: one command for every piece that runs on your computer or in CI. Each subcommand is
 * one of Freehand's existing scripts, run as it is, with your arguments passed straight through,
 * so `freehand marks proof.pdf --out x` is exactly `python3 skills/apply/read-marks.py proof.pdf --out x`.
 * The scripts keep their own usage notes; `freehand <command> --help` shows them, or run it bare.
 *
 *   freehand                     list the commands
 *   freehand <command> [args]    run one
 *
 * Python is a detail: three commands read Supernote files with supernotelib, a Python library. With
 * uv installed (docs.astral.sh/uv), they just run: each script names its own dependencies and uv
 * installs them on first use. Without uv, they run with python3 and need its requirements installed
 * with pip. FREEHAND_PYTHON picks another python (a virtualenv's, say), and wins over uv.
 */
import { execFileSync, spawn } from 'node:child_process'
import { constants } from 'node:os'
import { readFileSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runnable, source } from '../src/where.ts'

interface Command { runtime: 'node' | 'python'; script: string; about: string }

/** Every command, in the order a person meets them: send, read back, then setup. */
export const COMMANDS: Record<string, Command> = {
  render: { runtime: 'node', script: 'skills/send/render.ts', about: 'a markdown file to a PDF for the e-ink device, with its record' },
  clip: { runtime: 'node', script: 'skills/send/clip.ts', about: 'a web article to clean markdown, ready for render' },
  paper: { runtime: 'node', script: 'skills/send/send-to-paper.ts', about: "this repo's paper.yml: what is due (--plan), or render it (--out)" },
  watch: { runtime: 'node', script: 'cli/watch.ts', about: 'watch the synced folders on this computer, and run a command when pages arrive' },
  fetch: { runtime: 'python', script: 'skills/read/fetch-notebooks.py', about: 'download the notebooks that changed in Google Drive' },
  pages: { runtime: 'python', script: 'skills/read/read-pages.py', about: "notebook pages: what's new, changed and left to read, drawn for your AI" },
  marks: { runtime: 'python', script: 'skills/apply/read-marks.py', about: 'the marks on a PDF, each marked page drawn with its ink' },
  init: { runtime: 'node', script: 'cli/init.ts', about: 'start local: write the config for watch, and send a test page' },
  'add-repo': { runtime: 'node', script: 'skills/setup/add-repo.ts', about: 'add Send to paper to a repo checkout' },
  'check-settings': { runtime: 'node', script: 'skills/setup/check-settings.ts', about: 'check a freehand settings.json before it goes into Drive' },
}

export function usage(): string {
  const width = Math.max(...Object.keys(COMMANDS).map((c) => c.length))
  return ['usage: freehand <command> [args]', '', ...Object.entries(COMMANDS).map(([name, c]) => `  ${name.padEnd(width)}  ${c.about}`)].join('\n')
}

/** Whether uv is on the path. */
export function hasUv(): boolean {
  try { execFileSync('uv', ['--version'], { stdio: 'ignore' }); return true } catch { return false }
}

/** The program and arguments a command runs as. */
export function invocation(name: string, args: readonly string[], uv = hasUv()): [string, string[]] {
  const c = COMMANDS[name]
  if (c.runtime === 'node') return [process.execPath, [runnable(c.script), ...args]]
  const script = source(c.script)
  if (process.env.FREEHAND_PYTHON) return [process.env.FREEHAND_PYTHON, [script, ...args]]
  return uv ? ['uv', ['run', '--quiet', '--script', script, ...args]] : ['python3', [script, ...args]]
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
