/**
 * Reading a command line, the same way in every command. An option the command doesn't have, or one
 * left without its value, stops the command with a line that says which. Nothing is guessed: a
 * mistyped --plan must never send.
 */
import { parseArgs } from 'node:util'

/** A mistake in how a command was asked for. The command prints the message and exits 2. */
export class UsageError extends Error {
  override readonly name = 'UsageError'
}

export interface Args {
  /** A valued option's value (the last, when it was given more than once), or undefined. */
  opt(name: string): string | undefined
  /** Every value of a valued option, in the order given. */
  all(name: string): string[]
  /** Whether a flag was given. */
  has(name: string): boolean
  /** What was named without an option, in order. */
  readonly rest: readonly string[]
}

/**
 * How far one word is from another: letters added, dropped or changed, and two neighbours swapped,
 * each count one. So "--paln" is one from "--plan", and that is the option offered.
 */
function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)))
  const at = (i: number, j: number): number => d[i]?.[j] ?? 0
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1]
      let best = Math.min(at(i - 1, j) + 1, at(i, j - 1) + 1, at(i - 1, j - 1) + (same ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, at(i - 2, j - 2) + 1)
      d[i]![j] = best
    }
  }
  return at(a.length, b.length)
}

/**
 * Reads `argv` against the options a command has: `valued` take a value (`--title "A plan"` or
 * `--title="A plan"`), `flags` don't. Options are written as they are typed, with their dashes.
 * `--help` and `-h` are always known.
 */
export function readArgs(argv: readonly string[], spec: { valued?: readonly string[]; flags?: readonly string[] }): Args {
  const valued = spec.valued ?? []
  const flags = [...(spec.flags ?? []), '--help']
  const bare = (name: string): string => name.replace(/^--/, '')
  const options: NonNullable<Parameters<typeof parseArgs>[0]>['options'] = {}
  for (const name of valued) options[bare(name)] = { type: 'string', multiple: true }
  for (const name of flags) options[bare(name)] = name === '--help' ? { type: 'boolean', short: 'h' } : { type: 'boolean' }
  let values: Record<string, unknown>
  let rest: string[]
  try {
    const read = parseArgs({ args: [...argv], options, allowPositionals: true, strict: true })
    values = read.values
    rest = read.positionals
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    const named = /'(-[^'\s<]*)/.exec(message)?.[1]
    if ((e as { code?: string }).code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION' && named) {
      const name = named.split('=')[0]!
      const near = [...valued, ...flags].map((known) => ({ known, by: distance(name, known) })).sort((a, b) => a.by - b.by)[0]
      throw new UsageError(`there is no ${name} option${near && near.by <= 2 ? `: did you mean ${near.known}?` : ''}`)
    }
    if (named && /argument missing|ambiguous/.test(message)) throw new UsageError(`${named} needs a value after it`)
    if (named && /does not take an argument/.test(message)) throw new UsageError(`${named} takes no value`)
    throw new UsageError(message.split('. ')[0]!)
  }
  const given = (name: string): string[] => {
    const v = values[bare(name)]
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  }
  return {
    opt: (name) => given(name).at(-1),
    all: given,
    has: (name) => values[bare(name)] === true,
    rest,
  }
}
