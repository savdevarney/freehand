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
import { existsSync, readFileSync } from 'node:fs'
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
  /** The repos, of `repos`, whose own renderer the watcher may run. */
  runRenderers: string[]
  alive: string | null
  pages: { state: string; then: string | null }
  marksThen: string | null
  quietMinutes: number
  everySeconds: number
  exclude: string[]
  state: string
}

export const DEFAULT_CONFIG = join(homedir(), '.freehand', 'config.yml')

/** Reads and checks a config. Throws one message listing every problem. */
export function readConfig(file: string): WatchConfig {
  if (!existsSync(file)) throw new Error(`no config at ${file}: write one (cli/config.ts says what goes in it), or give folders and --run`)
  const raw = (parse(readFileSync(file, 'utf8')) ?? {}) as Record<string, unknown>
  const problems: string[] = []
  const str = (v: unknown, name: string): string | null => {
    if (v === undefined || v === null || v === '') return null
    if (typeof v !== 'string') { problems.push(`${name} should be text`); return null }
    return v
  }
  const list = (v: unknown, name: string): string[] => {
    if (v === undefined || v === null) return []
    if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) { problems.push(`${name} should be a list of paths`); return [] }
    return v as string[]
  }
  const num = (v: unknown, name: string, fallback: number): number => {
    if (v === undefined) return fallback
    if (typeof v !== 'number' || !(v > 0)) { problems.push(`${name} should be a number above 0`); return fallback }
    return v
  }
  const drive = str(raw.drive, 'drive')
  const driveDir = drive ? expand(drive) : null
  // A folder on the drive may be written from its top; anything else is a path on disk.
  const onDrive = (p: string): string => {
    if (p.startsWith('~') || isAbsolute(p)) return expand(p)
    if (!driveDir) { problems.push(`"${p}" is a path on the drive, but there's no drive:`); return p }
    return join(driveDir, p)
  }
  const on = (raw.on ?? {}) as Record<string, Record<string, unknown> | undefined>
  const config: WatchConfig = {
    drive: driveDir,
    settings: str(raw.settings, 'settings') ? onDrive(raw.settings as string) : null,
    notebooks: list(raw.notebooks, 'notebooks').map(onDrive),
    marks: list(raw.marks, 'marks').map(onDrive),
    repos: list(raw.repos, 'repos').map(expand),
    runRenderers: list(raw.run_renderers, 'run_renderers').map(expand),
    alive: str(raw.alive, 'alive') ? onDrive(raw.alive as string) : null,
    pages: { state: expand(str(on.pages?.state, 'on.pages.state') ?? join(homedir(), '.freehand', 'pages')), then: str(on.pages?.then, 'on.pages.then') },
    marksThen: str(on.marks?.then, 'on.marks.then'),
    quietMinutes: num(raw.quiet_minutes, 'quiet_minutes', 3),
    everySeconds: num(raw.every_seconds, 'every_seconds', 30),
    exclude: list(raw.exclude, 'exclude').map((s) => s.toLowerCase()),
    state: expand(str(raw.state, 'state') ?? join(homedir(), '.freehand', 'watch.json')),
  }
  for (const r of config.runRenderers) if (!config.repos.includes(r)) problems.push(`run_renderers: ${r} isn't one of repos`)
  if (config.repos.length && !config.drive) problems.push('repos need drive:, to know where the device\'s folders are')
  if (!config.notebooks.length && !config.marks.length && !config.repos.length) problems.push('nothing to watch: give notebooks, marks or repos')
  for (const [name, dirs] of [['notebooks', config.notebooks], ['marks', config.marks], ['repos', config.repos]] as const) {
    for (const d of dirs) if (!existsSync(d)) problems.push(`${name}: no folder at ${d}`)
  }
  if (problems.length) throw new Error(`${file}:\n${problems.map((p) => `  - ${p}`).join('\n')}`)
  return config
}

/**
 * Where the synced drive is, and the settings file if the config names one: all a command that
 * only sends needs. Unlike readConfig, it doesn't mind a config with nothing to watch.
 */
export function readDrive(file = DEFAULT_CONFIG): { drive: string; settings: string | null } {
  if (!existsSync(file)) throw new Error(`no config at ${file}: run freehand init, or say where the drive is with --drive <path>`)
  const raw = (parse(readFileSync(file, 'utf8')) ?? {}) as Record<string, unknown>
  if (typeof raw.drive !== 'string' || !raw.drive) throw new Error(`${file} has no drive: add one, or say where the drive is with --drive <path>`)
  const drive = expand(raw.drive)
  const s = typeof raw.settings === 'string' && raw.settings ? raw.settings : null
  return { drive, settings: s ? (s.startsWith('~') || isAbsolute(s) ? expand(s) : join(drive, s)) : null }
}
