/**
 * What every command's file shares: its notes (the comment it opens with, which is its --help), and
 * how it ends when it was asked for wrongly or couldn't do its job.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { readArgs, UsageError, type Args } from './args.ts'

/** A command file's notes: the comment it opens with. Pass the file's `import.meta.url`. */
export function notesOf(file: string): string {
  const text = readFileSync(file.startsWith('file:') ? fileURLToPath(file) : file, 'utf8')
  return (/\/\*\*\n([\s\S]*?)\n \*\//.exec(text)?.[1] ?? '').replace(/^ \* ?/gm, '')
}

/** A failure a command expects (a missing file, a setting that's wrong): its message is for the person. */
type Expected = abstract new (...args: never[]) => Error

/**
 * Runs a command's `main` and exits with its code. A UsageError prints one line and where the options
 * are listed, and exits 2. An `expected` failure prints its message and exits with its `code`, or 1.
 * Anything else is a bug, and keeps its stack.
 */
export async function runCommand(name: string, main: () => number | void | Promise<number | void>, expected: readonly Expected[] = []): Promise<never> {
  try {
    process.exit((await main()) ?? (typeof process.exitCode === 'number' ? process.exitCode : 0))
  } catch (e) {
    if (e instanceof UsageError) {
      console.error(`freehand ${name}: ${e.message}\n\`freehand ${name} --help\` lists its options.`)
      process.exit(2)
    }
    if (e instanceof Error && expected.some((kind) => e instanceof kind)) {
      console.error(`freehand ${name}: ${e.message}`)
      const code = (e as { code?: unknown }).code
      process.exit(typeof code === 'number' ? code : 1)
    }
    throw e
  }
}

/**
 * For a command that is one script from top to bottom: its options read from the command line, or
 * the script ended here. `--help` prints its notes and exits 0; a UsageError prints and exits 2.
 */
export function scriptArgs(name: string, file: string, spec: Parameters<typeof readArgs>[1], argv: readonly string[] = process.argv.slice(2)): Args {
  let given: Args
  try { given = readArgs(argv, spec) } catch (e) {
    if (!(e instanceof UsageError)) throw e
    console.error(`freehand ${name}: ${e.message}\n\`freehand ${name} --help\` lists its options.`)
    process.exit(2)
  }
  if (given.has('--help')) { console.log(notesOf(file)); process.exit(0) }
  return given
}
