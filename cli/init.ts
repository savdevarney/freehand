#!/usr/bin/env node
/**
 * freehand init: the start-local setup, in three questions. It writes ~/.freehand/config.yml for
 * `freehand watch`, checks it, gets the browser Freehand prints with, and sends a test page to the
 * device.
 *
 *   freehand init [--drive <path>] [--device supernote|remarkable] [--desktop <folder>] [--repo <path>]...
 *                 [--config <file>] [--force] [--no-test-page]
 *   freehand init --chromium
 *
 *   --drive     where the synced drive is on disk. Default: Google Drive for desktop's, found in
 *               ~/Library/CloudStorage. With several, the one the device syncs to; asked if that
 *               doesn't settle it. For a reMarkable, which is sent to directly, it is only where
 *               Freehand keeps its records (default ~/.freehand/remarkable)
 *   --device    which e-ink device: its folders inside the drive (supernote, the default, or remarkable)
 *   --desktop   a reMarkable's desktop app's folder, where its notebooks and marks are read from
 *               (never written). Default: where the app keeps it on this computer
 *   --repo      a repo whose paper.yml should be sent from this computer; repeat for more
 *   --force     write over an existing config
 *   --chromium  only get Freehand's own Chromium to print PDFs with (about 100 MB, kept in Playwright's
 *               own cache). Without it, Freehand prints with the Google Chrome or Microsoft Edge on
 *               this computer, and downloads its own only when there is neither
 *
 * Anything not given is asked for, in a terminal. Nothing here needs a Drive ID, Apps Script or a
 * GitHub token: without a freehand/settings.json in the drive, it writes one of folder paths only.
 *
 * For a reMarkable, init finds the desktop app's folder, writes the same two files (the config, and a
 * settings.json that names the tablet), and says what to do next: pair with your reMarkable account
 * (freehand remarkable pair) or plug the tablet in. It sends no test page: nothing is paired yet.
 * reMarkable support is an early preview: `freehand remarkable status` shows what Freehand can reach.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { parse } from 'yaml'
import { readArgs } from '../src/args.ts'
import { notesOf, runCommand } from '../src/command.ts'
import { DEVICES } from '../src/devices/index.ts'
import { browserReady, chromiumReady, installChromium } from './chromium.ts'
import { DEFAULT_CONFIG, readConfig } from './config.ts'
import { expand, localFolders } from './place.ts'
import { workflowFor } from '../skills/send/send-to-paper.ts'
import { freehand } from './steps.ts'
import { CommandFailed } from './watcher.ts'

/** Google Drive for desktop's drives on this computer: ~/Library/CloudStorage/GoogleDrive-<account>/My Drive. */
export function findDrives(home = homedir()): string[] {
  const top = join(home, 'Library', 'CloudStorage')
  if (!existsSync(top)) return []
  return readdirSync(top).filter((d) => d.startsWith('GoogleDrive-')).map((d) => join(top, d, 'My Drive')).filter((d) => existsSync(d))
}

/**
 * The reMarkable desktop app's folder on this computer, or null: the first place that has
 * documents in it (`<id>.metadata` files). The macOS app is sandboxed, so its folder is inside its
 * container; an older one kept it in Application Support. Only looked at, never written.
 */
export function findRemarkableDesktop(home = homedir()): string | null {
  const places = [
    join(home, 'Library', 'Containers', 'com.remarkable.desktop', 'Data', 'Library', 'Application Support', 'remarkable', 'desktop'),
    join(home, 'Library', 'Application Support', 'remarkable', 'desktop'),
  ]
  return places.find((d) => { try { return readdirSync(d).some((f) => f.endsWith('.metadata')) } catch { return false } }) ?? null
}

/** Where Freehand keeps what it sent to a device that is sent to directly: it has no synced drive. */
export const recordsHome = (home = homedir()): string => join(home, '.freehand', 'remarkable')

/** A settings.json of folder paths only: all `freehand paper --place` and `freehand watch` need. */
export function folderSettings(device: string): string {
  const d = DEVICES[device].folders.documents
  return JSON.stringify({
    freehand: 1, tablet: device, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    documents: { folder: d }, proofs: { folder: `${d}/proofs` }, copies: { folder: `${d}/study` }, sent: { folder: 'freehand/sent' },
  }, null, 2) + '\n'
}

/** The config, written out with a line on what each part does. */
export function configText(o: { drive: string; device: string; repos: string[]; desktop?: string }): string {
  const home = homedir()
  const short = (p: string): string => (p.startsWith(home + '/') ? `~${p.slice(home.length)}` : p)
  // A device that is sent to directly has no synced drive: `drive` holds Freehand's records, and its ink is read from its desktop app's folder.
  const direct = DEVICES[o.device].sends === 'direct' && o.desktop
  return [
    '# freehand watch reads this (freehand init wrote it; cli/config.ts says what else can go in it).',
    `drive: ${short(o.drive)}${direct ? '   # where Freehand keeps its records of what it sent. The tablet is sent to directly.' : ''}`,
    ...(direct ? ['settings: freehand/settings.json   # names the tablet and the folders on it'] : []),
    ...(direct
      ? [`notebooks: [${short(o.desktop!)}]   # the desktop app's folder: read, never written`, `marks: [${short(o.desktop!)}]`]
      : [`notebooks: [${DEVICES[o.device].folders.notebooks}]   # new pages are recorded, and drawn for on.pages.then`]),
    `repos: [${o.repos.map(short).join(', ')}]   # a new commit sends what its paper.yml has due`,
    '# run_renderers: []   # repos whose paper.yml may run a renderer of its own from the watcher',
    'on:',
    '  pages:',
    '    state: ~/.freehand/pages',
    '    # then: claude -p "read my new pages in $FREEHAND_PAGES"',
    '',
  ].join('\n')
}

/**
 * What to tell someone about a repo they listed, or null when the watcher will simply send it:
 * a repo with nothing to send, or one the Send to paper workflow already sends.
 */
export function repoNote(repo: string): string | null {
  const file = join(repo, 'paper.yml')
  if (!existsSync(file)) return 'it has no paper.yml yet, so there is nothing to send. https://freehand.sh/docs/reference/paper-yml/ says what goes in one.'
  const workflow = workflowFor(repo)
  const placedBy = ((parse(readFileSync(file, 'utf8')) ?? {}) as { placed_by?: unknown }).placed_by
  // An older paper.yml: any placed_by but `workflow` keeps the workflow off (skills/send/send-to-paper.ts).
  const workflowOff = placedBy !== undefined && placedBy !== null && placedBy !== 'workflow'
  if (workflow && !workflowOff) return `it has the Send to paper workflow (${workflow}), so GitHub sends it and the watcher leaves it alone. \`freehand send\` in it still sends from here.`
  return null
}

/** What to do after init for a reMarkable: pair, or plug in. No test page: nothing is paired yet. */
export function tabletNext(desktop: string): string {
  return [
    `Reading from the reMarkable desktop app's folder (${desktop}), which Freehand never writes to.`,
    'Next, to send to your tablet, either:',
    '  - pair with your reMarkable account:  freehand remarkable pair   (it says where to get the one-time code), or',
    '  - plug the tablet in and switch on Settings > Storage > USB web interface.',
    'reMarkable support is an early preview: `freehand remarkable status` shows what Freehand can reach. Then send one PDF first:  freehand send <file.md>',
  ].join('\n')
}

const TEST_PAGE = `# Freehand is set up

This page came from your computer, through your sync app, with no Apps Script or GitHub in between.

Write anything on the next line and sync, and \`freehand watch\` will see it.
`

async function main(): Promise<void> {
  const given = readArgs(process.argv.slice(2), { valued: ['--config', '--desktop', '--device', '--drive', '--repo'], flags: ['--force', '--no-test-page', '--chromium'] })
  if (given.has('--help')) { console.log(notesOf(import.meta.url)); return }
  if (given.rest.length) throw new Error(`init takes options only, not "${given.rest[0]}"`)
  if (given.has('--chromium')) return await getChromium(true)
  const opt = given.opt
  const tty = process.stdin.isTTY
  const rl = tty ? createInterface({ input: process.stdin, output: process.stdout }) : null
  const ask = async (q: string, fallback?: string): Promise<string> => {
    if (!rl) {
      if (fallback !== undefined) return fallback
      throw new Error(`${q} (not in a terminal: give it as a flag; see freehand init --help)`)
    }
    return ((await rl.question(`${q}${fallback ? ` [${fallback}]` : ''} `)).trim() || fallback) ?? ''
  }
  try {
    const configFile = expand(opt('--config') ?? DEFAULT_CONFIG)
    if (existsSync(configFile) && !given.has('--force')) throw new Error(`${configFile} is already there: freehand watch --status shows it; --force writes over it`)

    // 1. Which device?
    const device = opt('--device') ?? await ask(`Which device? (${Object.keys(DEVICES).join(', ')})`, 'supernote')
    const folderNames = Object.hasOwn(DEVICES, device) ? DEVICES[device].folders : undefined
    if (!folderNames) throw new Error(`no folders known for ${device}: add it to DEVICES in src/devices/index.ts`)
    const direct = DEVICES[device].sends === 'direct'
    const synced = (d: string): boolean => Object.values(folderNames).every((f) => existsSync(join(d, f)))

    // 2. Where are its folders? A device that is sent to directly has none on this computer: Freehand
    // keeps its own records in a folder of its own, and reads the device's ink from its desktop app's folder.
    let desktop: string | undefined
    if (direct) {
      const named = opt('--desktop')
      desktop = named ? expand(named) : findRemarkableDesktop() ?? undefined
      if (!desktop) throw new Error("reMarkable's desktop app's folder isn't on this computer. Install reMarkable's desktop app (from remarkable.com), sign in, let it sync, and run this again; or name its folder with --desktop <folder>.")
      if (!existsSync(desktop)) throw new Error(`no folder at ${desktop}`)
    }
    let drive = direct ? opt('--drive') ?? recordsHome() : opt('--drive')
    if (!drive) {
      const found = findDrives()
      // With several accounts, the drive is the one the device syncs to; only when that doesn't settle it is it asked.
      const mine = found.length === 1 ? found : found.filter(synced)
      if (mine.length === 1) { drive = mine[0]; console.log(`Your drive: ${drive}`) }
      else if (!found.length) drive = await ask('Where is the drive on disk (the folder your sync app keeps)?')
      else {
        const list = found.map((d, i) => `  ${i + 1}. ${d}`).join('\n')
        if (!rl) throw new Error(`more than one drive is synced to this computer, so say which with --drive:\n${list}`)
        const answer = await ask(`Which drive?\n${list}\n>`, '1')
        drive = /^\d+$/.test(answer) ? found[Number(answer) - 1] : answer
        if (!drive) throw new Error(`there is no drive ${answer}: pick 1 to ${found.length}`)
      }
    }
    if (!drive) throw new Error('no drive given')
    drive = expand(drive)
    if (!direct) for (const f of Object.values(folderNames)) if (!existsSync(join(drive, f))) throw new Error(`no ${f} in ${drive}: has your ${device} synced to this drive yet?`)
    const settings = join(drive, 'freehand', 'settings.json')
    if (!existsSync(settings)) {
      mkdirSync(dirname(settings), { recursive: true })
      writeFileSync(settings, folderSettings(device))
      console.log(`Wrote ${settings}: where proofs, copies and records go.`)
    }
    // Placing on disk needs its folders to be there; a device that has never had a proofs or study
    // folder hasn't made them yet. (Folders below these are made as they're needed.)
    const folders = localFolders(drive, settings)
    // On the tablet itself the folders are made when something is sent into them.
    for (const d of direct ? [folders.sent] : [folders.documents, folders.copies, folders.proofs, folders.sent]) mkdirSync(d, { recursive: true })

    // 3. Which repos?
    let repos = given.all('--repo').map(expand)
    if (!repos.length && rl) {
      const cwd = process.cwd()
      const answer = await ask('Which repos should send to paper from here? (paths, comma-separated; blank for none)', existsSync(join(cwd, 'paper.yml')) ? cwd : '')
      repos = answer.split(',').map((r) => r.trim()).filter(Boolean).map(expand)
    }

    mkdirSync(dirname(configFile), { recursive: true })
    writeFileSync(configFile, configText({ drive, device, repos, ...(desktop ? { desktop } : {}) }))
    readConfig(configFile) // throws, listing every problem
    console.log(`Wrote ${configFile}.`)
    for (const r of repos) { const note = repoNote(r); if (note) console.log(`  ${r}: ${note}`) }

    if (direct) {
      console.log(tabletNext(desktop!))
      return
    }
    if (!given.has('--no-test-page')) {
      await getChromium(false)
      const dir = mkdtempSync(join(tmpdir(), 'freehand-init-'))
      try {
        writeFileSync(join(dir, 'test.md'), TEST_PAGE)
        // Waited for: the folder it reads from is removed below. A failure throws CommandFailed, which says why.
        try {
          await freehand('send', [join(dir, 'test.md'), '--copy', '--title', 'Freehand test page', '--drive', drive, '--settings', settings])
        } catch (e) {
          if (e instanceof CommandFailed) throw new Error(`the config is written, but the test page wasn't sent: freehand send ${e.reason} (what it said is above). Once that's put right, \`freehand init --force\` sends it again.`)
          throw e
        }
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
      console.log('Sync the device and the test page will be in your reading copies.')
    }
    console.log([
      'Next, send something to mark up:  freehand send <file.md>   or   freehand send <a web address>',
      'To have new pages and marks noticed on their own:  freehand watch --install',
      'A first proof, step by step: https://freehand.sh/docs/tutorials/first-proof/',
    ].join('\n'))
  } finally {
    rl?.close()
  }
}

/**
 * Gets Freehand's own Chromium, saying so first: it is a large download. Unless the person asked for
 * it, only when there is no other browser to print with.
 */
async function getChromium(asked: boolean): Promise<void> {
  if (asked && await chromiumReady()) { console.log("Freehand's own Chromium is already here."); return }
  if (!asked && await browserReady()) return
  console.log('Getting Chromium, the browser Freehand prints with (about 100 MB, once)...')
  if (await installChromium() !== 0) throw new Error("Chromium didn't install (what went wrong is above). `freehand init --chromium` tries again; anything init wrote is still there.")
}

if (import.meta.main) await runCommand('init', main, [Error])
