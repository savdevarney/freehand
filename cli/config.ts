/**
 * The config `freehand watch` runs from: ~/.freehand/config.yml, or --config <file>. One per
 * person; each repo keeps its own paper.yml. Paths may start with ~/, and folders on the drive may
 * be written from its top (Supernote/Note) instead of in full.
 *
 *   drive: ~/Library/CloudStorage/GoogleDrive-<account>/My Drive   where the synced drive is on disk
 *   settings: freehand/settings.json        optional: the settings the freehand script reads (default)
 *   notebooks: [Supernote/Note]             folders of notebooks to read when pages sync
 *   marks: [Supernote/Document/proofs]      folders of marked PDFs to read when marks sync
 *   repos: [~/notes]                        repos whose paper.yml says placed_by: local
 *   alive: freehand/inbox                   optional: the freehand script leaves the work to this
 *                                           computer while it runs (see src/watch.ts, the handoff)
 *   on:
 *     pages: {state: ~/notes/freehand/pages, then: <command>}
 *     marks: {then: <command>}
 *   quiet_minutes: 3                        wait this long after the newest change
 *   every_seconds: 30                       how often to look
 *   exclude: [private.note]                 never these files
 *   state: ~/.freehand/watch.json           what this watcher has handled
 */
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import * as Either from 'effect/Either'
import * as ParseResult from 'effect/ParseResult'
import * as Schema from 'effect/Schema'
import * as FileSystem from '@effect/platform/FileSystem'
import * as NodeFileSystem from '@effect/platform-node/NodeFileSystem'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { parse } from 'yaml'
import { expand } from './place.ts'

export interface WatchConfig {
  drive: string | null
  settings: string | null
  notebooks: string[]
  marks: string[]
  repos: string[]
  alive: string | null
  pages: { state: string; then: string | null }
  marksThen: string | null
  quietMinutes: number
  everySeconds: number
  exclude: string[]
  state: string
}

export const DEFAULT_CONFIG = join(homedir(), '.freehand', 'config.yml')

/** The config is missing or wrong. `problems` lists every one, so they can all be fixed in one go. */
export class ConfigError extends Data.TaggedError('ConfigError')<{ file: string; problems: readonly string[]; missing?: boolean }> {
  get message(): string {
    if (this.missing) return `no config at ${this.file}: write one (cli/config.ts says what goes in it), or give folders and --run`
    return `${this.file}:\n${this.problems.map((p) => `  - ${p}`).join('\n')}`
  }
}

// What each setting may be, as a Schema. A setting may be left out, or empty (`drive:`), which
// both mean "not set". The `message` is what is shown when the value is the wrong kind.
const said = (m: string) => ({ message: () => m })
const optional = <A, I>(s: Schema.Schema<A, I>) => Schema.optionalWith(s, { exact: true, nullable: true })
const text = (name: string) => optional(Schema.String.annotations(said(`${name} should be text`)))
const paths = (name: string) => optional(Schema.Array(Schema.String.annotations(said(`${name} should be a list of paths`))).annotations(said(`${name} should be a list of paths`)))
const above0 = (name: string) => optional(Schema.Number.annotations(said(`${name} should be a number above 0`)).pipe(Schema.filter((n) => n > 0, said(`${name} should be a number above 0`))))

const Fields = {
  drive: text('drive'),
  settings: text('settings'),
  notebooks: paths('notebooks'),
  marks: paths('marks'),
  repos: paths('repos'),
  alive: text('alive'),
  on: optional(Schema.Struct({
    pages: optional(Schema.Struct({ state: text('on.pages.state'), then: text('on.pages.then') })),
    marks: optional(Schema.Struct({ then: text('on.marks.then') })),
  })),
  quiet_minutes: above0('quiet_minutes'),
  every_seconds: above0('every_seconds'),
  exclude: paths('exclude'),
  state: text('state'),
}
const RawConfig = Schema.Struct(Fields)
type Raw = Partial<Schema.Schema.Type<typeof RawConfig>>

/** Every problem with the shape of the values, one line each. */
function shapeProblems(error: ParseResult.ParseError): string[] {
  const lines = ParseResult.ArrayFormatter.formatErrorSync(error).flatMap((issue) => {
    if (issue.message.startsWith('Expected null')) return [] // the other half of "may be empty"; the real message is the one before
    if (issue.message.startsWith('Expected')) return [`${issue.path.join('.') || 'the config'} is the wrong kind of value`]
    return [issue.message]
  })
  return [...new Set(lines)]
}

/** What can be made of the values that are fine, so the other checks can still run on them. */
function validParts(input: Record<string, unknown>): Raw {
  const parts: Record<string, unknown> = {}
  for (const key of Object.keys(Fields) as (keyof typeof Fields)[]) {
    const one = Schema.decodeUnknownEither(Schema.Struct({ [key]: Fields[key] }))({ [key]: input[key] })
    if (Either.isRight(one)) Object.assign(parts, one.right)
  }
  return parts as Raw
}

/** Reads and checks a config. Fails with one ConfigError listing every problem. */
export function readConfig(file: string): Effect.Effect<WatchConfig, ConfigError, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    if (!(yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false)))) return yield* new ConfigError({ file, problems: [], missing: true })
    const read = yield* Effect.either(Effect.flatMap(fs.readFileString(file), (yml) => Effect.try(() => parse(yml) as unknown)))
    if (Either.isLeft(read)) return yield* new ConfigError({ file, problems: [`could not be read: ${read.left.message}`] })
    const input = (read.right ?? {}) as Record<string, unknown>
    if (typeof input !== 'object' || Array.isArray(input)) return yield* new ConfigError({ file, problems: ['the config should be a list of name: value lines'] })

    const decoded = Schema.decodeUnknownEither(RawConfig, { errors: 'all' })(input)
    const problems = Either.isLeft(decoded) ? shapeProblems(decoded.left) : []
    const raw: Raw = Either.isRight(decoded) ? decoded.right : validParts(input)

    const drive = raw.drive || null
    const driveDir = drive ? expand(drive) : null
    // A folder on the drive may be written from its top; anything else is a path on disk.
    const onDrive = (p: string): string => {
      if (p.startsWith('~') || isAbsolute(p)) return expand(p)
      if (!driveDir) { problems.push(`"${p}" is a path on the drive, but there's no drive:`); return p }
      return join(driveDir, p)
    }
    const on = raw.on ?? {}
    const config: WatchConfig = {
      drive: driveDir,
      settings: raw.settings ? onDrive(raw.settings) : null,
      notebooks: (raw.notebooks ?? []).map(onDrive),
      marks: (raw.marks ?? []).map(onDrive),
      repos: (raw.repos ?? []).map(expand),
      alive: raw.alive ? onDrive(raw.alive) : null,
      pages: { state: expand(on.pages?.state || join(homedir(), '.freehand', 'pages')), then: on.pages?.then || null },
      marksThen: on.marks?.then || null,
      quietMinutes: raw.quiet_minutes ?? 3,
      everySeconds: raw.every_seconds ?? 30,
      exclude: (raw.exclude ?? []).map((s) => s.toLowerCase()),
      state: expand(raw.state || join(homedir(), '.freehand', 'watch.json')),
    }
    if (config.repos.length && !config.drive) problems.push('repos need drive:, to know where the device\'s folders are')
    if (!config.notebooks.length && !config.marks.length && !config.repos.length) problems.push('nothing to watch: give notebooks, marks or repos')
    for (const [name, dirs] of [['notebooks', config.notebooks], ['marks', config.marks], ['repos', config.repos]] as const) {
      for (const d of dirs) if (!(yield* fs.exists(d).pipe(Effect.orElseSucceed(() => false)))) problems.push(`${name}: no folder at ${d}`)
    }
    if (problems.length) return yield* new ConfigError({ file, problems })
    return config
  })
}

/**
 * For callers that are not Effect programs (freehand init): the same check, as a promise that
 * rejects with the ConfigError. Calling readConfig and forgetting to run it checks nothing, and
 * TypeScript does not warn, so such a caller needs this.
 */
export async function readConfigAsync(file: string): Promise<WatchConfig> {
  const result = await Effect.runPromise(Effect.either(readConfig(file).pipe(Effect.provide(NodeFileSystem.layer))))
  if (Either.isLeft(result)) throw result.left
  return result.right
}
