#!/usr/bin/env node
/**
 * freehand watch: the watcher, on your computer. It watches the e-ink device's folders as Google
 * Drive for desktop (or any sync app) keeps them on disk, and when new pages or marks have synced
 * and the folder has gone quiet, it runs your command: read the pages, start an agent, anything.
 * Nothing goes through GitHub, and no token is needed. The rules are the freehand script's own
 * (src/watch.ts), so both watchers behave alike.
 *
 *   freehand watch <folder>... --run "<command>" [--state <file>] [--quiet <minutes>] [--every <seconds>]
 *                  [--exclude a.note,b.note] [--alive <inbox folder>] [--once]
 *   freehand watch <folder>... --run "<command>" ... --install     (macOS: check every minute in the background)
 *   freehand watch --uninstall
 *
 *   <folder>    a folder of notebooks or marked PDFs, on disk (for a Supernote syncing to Google
 *               Drive: Supernote/Note, and the Document folders you mark PDFs in). Its own files
 *               only, not its subfolders, as with the script's FOLDER_IDS.
 *   --run       run by /bin/sh once per batch of changes, with FREEHAND_CHANGED (a JSON list of the
 *               paths that changed) and FREEHAND_TEXT (the same in words) in its environment.
 *               Exit 0 and the changes are handled; anything else and they're tried again after
 *               five minutes.
 *   --state     where it remembers the last change handled (default ~/.freehand/watch.json)
 *   --alive     your freehand inbox folder, on disk: while this watcher runs it keeps a small
 *               freehand-watcher.json there, and the freehand script leaves the pages to it
 *   --once      one check, then exit (for cron or launchd); otherwise every --every seconds (30)
 *
 * It polls instead of waiting for file-system events: a sync app's events are unreliable (Drive
 * for desktop's streaming mode shows files before their contents arrive), events are lost while a
 * laptop sleeps, and listing a few folders every 30 seconds costs nothing.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync, rmSync } from 'node:fs'
import { spawn, execFileSync } from 'node:child_process'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ALIVE_EVERY_MS, ALIVE_FILE, changedText, nextStep, wantedFile, type Change, type WatchStep } from '../src/watch.ts'

// The three parts of a watcher (src/watch.ts), as interfaces, so the decision logic is the same
// whatever notices the changes or acts on them. The ones below are for a folder on disk and a
// shell command; tests and other setups pass their own.

/** Notice: the e-ink device's files, each with when it last changed. */
export interface Source { list(): Change[] }
/** Act: start the reading. Resolves true once it has been handled. */
export interface Action { run(changed: readonly Change[]): Promise<boolean> }
/** Where the watcher remembers what it has handled. */
export interface State { lastSeen: string | null; failedAt?: string }
export interface StateStore { load(): State; save(s: State): void }
/** Optional: tells the freehand script that this watcher is on. */
export interface Heartbeat { beat(now: number): void }

/** After a failed run, wait this long before trying the same changes again. */
export const RETRY_MS = 5 * 60 * 1000

export type CheckResult = WatchStep['kind'] | 'failed' | 'retry-later'

// Fields are declared and assigned by hand: Node runs this file by stripping its types, and
// constructor parameter properties (`private readonly x`) aren't plain type annotations.
export class Watcher {
  private readonly source: Source
  private readonly action: Action
  private readonly store: StateStore
  private readonly quietMs: number
  private readonly heartbeat: Heartbeat | undefined
  private readonly log: (line: string) => void

  constructor(source: Source, action: Action, store: StateStore, quietMs: number, heartbeat?: Heartbeat, log: (line: string) => void = (l) => console.log(l)) {
    this.source = source
    this.action = action
    this.store = store
    this.quietMs = quietMs
    this.heartbeat = heartbeat
    this.log = log
  }

  /** One check, as the freehand script does every minute. */
  async check(now = Date.now()): Promise<CheckResult> {
    this.heartbeat?.beat(now)
    const state = this.store.load()
    const step = nextStep(state.lastSeen, this.source.list(), now, this.quietMs)
    if (step.kind === 'start') {
      this.store.save({ lastSeen: step.lastSeen })
      this.log('watch: first check, watching from now.')
    } else if (step.kind === 'wait') {
      this.log(`watch: ${step.changed.length} file(s) changed; waiting for the folder to be quiet.`)
    } else if (step.kind === 'run') {
      if (state.failedAt && now - Date.parse(state.failedAt) < RETRY_MS) return 'retry-later'
      this.log(`watch: ${changedText(step.changed)}`)
      if (!(await this.action.run(step.changed))) {
        this.store.save({ lastSeen: state.lastSeen, failedAt: new Date(now).toISOString() })
        this.log(`watch: the command failed; trying again in ${RETRY_MS / 60000} minutes.`)
        return 'failed'
      }
      this.store.save({ lastSeen: step.newest }) // only once it worked, so a failure is retried
    }
    return step.kind
  }
}

/** Folders on disk: their own .note and .mark files (not subfolders), by full path. */
export class FolderSource implements Source {
  private readonly folders: readonly string[]
  private readonly exclude: readonly string[]
  constructor(folders: readonly string[], exclude: readonly string[] = []) {
    this.folders = folders
    this.exclude = exclude
  }
  list(): Change[] {
    const found: Change[] = []
    for (const folder of this.folders) {
      for (const entry of readdirSync(folder, { withFileTypes: true })) {
        if (!entry.isFile() || !wantedFile(entry.name, this.exclude)) continue
        const path = join(folder, entry.name)
        found.push({ name: path, modifiedTime: statSync(path).mtime.toISOString() })
      }
    }
    return found
  }
}

/** A shell command, with what changed in its environment. */
export class CommandAction implements Action {
  private readonly command: string
  constructor(command: string) { this.command = command }
  run(changed: readonly Change[]): Promise<boolean> {
    return new Promise((done) => {
      const child = spawn('/bin/sh', ['-c', this.command], {
        stdio: 'inherit',
        env: { ...process.env, FREEHAND_CHANGED: JSON.stringify(changed.map((c) => c.name)), FREEHAND_TEXT: changedText(changed) },
      })
      child.on('error', () => done(false))
      child.on('exit', (code) => done(code === 0))
    })
  }
}

export class JsonStateStore implements StateStore {
  private readonly file: string
  constructor(file: string) { this.file = file }
  load(): State {
    if (!existsSync(this.file)) return { lastSeen: null }
    return { lastSeen: null, ...(JSON.parse(readFileSync(this.file, 'utf8')) as Partial<State>) }
  }
  save(s: State): void {
    mkdirSync(dirname(this.file), { recursive: true })
    writeFileSync(this.file, JSON.stringify(s, null, 2) + '\n')
  }
}

/** Writes ALIVE_FILE into the inbox folder, every ALIVE_EVERY_MS at most, so Drive isn't kept busy. */
export class AliveFile implements Heartbeat {
  private readonly inbox: string
  constructor(inbox: string) { this.inbox = inbox }
  beat(now: number): void {
    const file = join(this.inbox, ALIVE_FILE)
    if (existsSync(file) && now - statSync(file).mtimeMs < ALIVE_EVERY_MS) return
    writeFileSync(file, JSON.stringify({ at: new Date(now).toISOString() }) + '\n')
  }
}

// ---------------------------------------------------------------------------------------------
// Running in the background on macOS: a launch agent that runs one check a minute.

export const AGENT_LABEL = 'dev.freehand.watch'
const agentPath = (): string => join(homedir(), 'Library', 'LaunchAgents', `${AGENT_LABEL}.plist`)

/** The launch agent: this same command with --once, every minute, logging to ~/.freehand/watch.log. */
export function launchAgent(program: readonly string[], logFile: string): string {
  const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${AGENT_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${program.map((a) => `    <string>${esc(a)}</string>`).join('\n')}
  </array>
  <key>StartInterval</key><integer>60</integer>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>${esc(logFile)}</string>
  <key>StandardErrorPath</key><string>${esc(logFile)}</string>
</dict>
</plist>
`
}

function launchctl(...args: string[]): void {
  try { execFileSync('launchctl', args, { stdio: 'ignore' }) } catch { /* not loaded yet, or already gone */ }
}

// ---------------------------------------------------------------------------------------------

const USAGE = 'usage: freehand watch <folder>... --run "<command>" [--state <file>] [--quiet <minutes>] [--every <seconds>] [--exclude a.note,b.note] [--alive <inbox folder>] [--once | --install] | --uninstall'
const VALUED = new Set(['--run', '--state', '--quiet', '--every', '--exclude', '--alive'])

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const opt = (n: string): string | undefined => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined)
  if (args.includes('--uninstall')) {
    launchctl('bootout', `gui/${process.getuid?.()}/${AGENT_LABEL}`)
    rmSync(agentPath(), { force: true })
    console.log(`watch: removed ${agentPath()}`)
    return
  }
  const folders = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && VALUED.has(args[i - 1]))).map((f) => resolve(f))
  const command = opt('--run')
  const missing = folders.filter((f) => !existsSync(f) || !statSync(f).isDirectory())
  if (!folders.length || !command || missing.length) {
    if (missing.length) console.error(`not a folder: ${missing.join(', ')}`)
    console.error(USAGE)
    process.exit(2)
  }
  const stateFile = resolve(opt('--state') ?? join(homedir(), '.freehand', 'watch.json'))
  const alive = opt('--alive')
  if (alive && !existsSync(alive)) { console.error(`not a folder: ${alive}`); process.exit(2) }

  const quiet = opt('--quiet') ?? '3'
  const exclude = (opt('--exclude') ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean)

  if (args.includes('--install')) {
    if (process.platform !== 'darwin') { console.error('--install is for macOS; elsewhere, run this with --once from cron.'); process.exit(2) }
    // The same watch, spelled out in full paths, with --once: launchd starts it every minute.
    const program = [process.execPath, fileURLToPath(import.meta.url), ...folders, '--run', command, '--state', stateFile, '--quiet', quiet,
      ...(exclude.length ? ['--exclude', exclude.join(',')] : []), ...(alive ? ['--alive', resolve(alive)] : []), '--once']
    const log = join(homedir(), '.freehand', 'watch.log')
    mkdirSync(dirname(log), { recursive: true })
    mkdirSync(dirname(agentPath()), { recursive: true })
    writeFileSync(agentPath(), launchAgent(program, log))
    launchctl('bootout', `gui/${process.getuid?.()}/${AGENT_LABEL}`)
    execFileSync('launchctl', ['bootstrap', `gui/${process.getuid?.()}`, agentPath()])
    console.log(`watch: checking every minute in the background (${agentPath()}); log: ${log}. Stop with: freehand watch --uninstall`)
    return
  }

  const quietMs = Number(quiet) * 60000
  const watcher = new Watcher(new FolderSource(folders, exclude), new CommandAction(command), new JsonStateStore(stateFile), quietMs, alive ? new AliveFile(alive) : undefined)
  if (args.includes('--once')) { await watcher.check(); return }
  const everyMs = Number(opt('--every') ?? '30') * 1000
  console.log(`watch: watching ${folders.join(', ')} every ${everyMs / 1000} seconds.`)
  for (;;) {
    try { await watcher.check() } catch (e) { console.error(`watch: ${(e as Error).message}`) }
    await new Promise((r) => setTimeout(r, everyMs))
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) await main()
