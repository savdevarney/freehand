#!/usr/bin/env node
/**
 * Your reMarkable: pair this computer with your reMarkable account, and see what Freehand can reach.
 * Written from the open clients' code, and not yet tried on a tablet.
 *
 *   node cli/remarkable.ts pair [--code <one-time code>]
 *   node cli/remarkable.ts status
 *
 * `pair` lets Freehand send PDFs to your tablet through reMarkable's cloud. Get a one-time code at
 * https://my.remarkable.com/device/desktop/connect (sign in; it shows a code that works once, for
 * a few minutes), then give it here: at the prompt, or with --code. Freehand trades it for a token
 * and keeps the token in ~/.freehand/remarkable.json, readable by you alone. The token is a
 * password for your whole reMarkable account: it is never printed, and nothing else is sent
 * anywhere with it. Pairing again replaces it. The cloud is a private service that reMarkable
 * hasn't published, and it may need a Connect plan; the cable is the other way to send.
 *
 * `status` changes nothing and says three things: whether this computer is paired, whether the
 * reMarkable desktop app's folder is here (where your notebooks and marks are read from, and never
 * written to), and whether the tablet answers over the USB cable (Settings > Storage > USB web
 * interface switched on). It also says which of the cloud and the cable `freehand send` will use:
 * what settings.json says in "remarkable": { "send": "cloud" | "usb" }, else the cloud once paired,
 * else the cable.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { createInterface } from 'node:readline/promises'
import { readArgs, UsageError } from '../src/args.ts'
import { notesOf, runCommand } from '../src/command.ts'
import { PAIRING_URL } from '../src/devices/remarkable/send/cloud.ts'
import { pair, readPairing, tokenPath } from '../src/devices/remarkable/send/token.ts'
import { DEFAULT_USB_HOST, RemarkableUsb } from '../src/devices/remarkable/send/usb.ts'
import { DEFAULT_CONFIG, readDrive } from './config.ts'
import { findRemarkableDesktop } from './init.ts'
import { settingsFile } from './place.ts'

/** What the commands may be handed instead of the real world, for tests. */
export interface Io {
  home?: string
  fetch?: typeof globalThis.fetch
  /** The config to find the settings through. */
  config?: string
  /** The one-time code, asked for in a terminal when it isn't given. */
  ask?: (question: string) => Promise<string>
  log?: (line: string) => void
}

/** The `remarkable.send` setting of the person's settings.json, or undefined: they may have none yet. */
function sendSetting(config: string): 'cloud' | 'usb' | undefined {
  try {
    const at = readDrive(config)
    const file = at.settings ?? settingsFile(at.drive)
    const send = (JSON.parse(readFileSync(file, 'utf8')) as { remarkable?: { send?: unknown } }).remarkable?.send
    return send === 'cloud' || send === 'usb' ? send : undefined
  } catch {
    return undefined
  }
}

export async function pairMain(code: string | undefined, io: Io = {}): Promise<void> {
  const log = io.log ?? console.log
  const home = io.home ?? homedir()
  let given = code
  if (!given) {
    log(`Get a one-time code at ${PAIRING_URL} (sign in; it shows a code that works once, for a few minutes).`)
    if (io.ask) given = await io.ask('Code: ')
    else if (process.stdin.isTTY) {
      const rl = createInterface({ input: process.stdin, output: process.stdout })
      try { given = await rl.question('Code: ') } finally { rl.close() }
    } else throw new UsageError('give the one-time code with --code <code> (it is not a terminal, so there is no prompt)')
  }
  if (!given.trim()) throw new UsageError(`no code given: get one at ${PAIRING_URL}`)
  const replacing = readPairing(tokenPath(home)) !== null
  const saved = await pair(given, { file: tokenPath(home), ...(io.fetch ? { fetch: io.fetch } : {}) })
  log(`${replacing ? 'Paired again; the old pairing is replaced.' : 'Paired.'} Saved in ${saved}, readable by you alone. Freehand will send to your reMarkable cloud now.`)
  log('Try one PDF first: freehand send <file.md>. `freehand remarkable status` shows what is set up.')
}

/** The lines `status` says. It changes nothing. */
export async function statusLines(io: Io = {}): Promise<string[]> {
  const home = io.home ?? homedir()
  const lines: string[] = []
  let paired = false
  try {
    const p = readPairing(tokenPath(home))
    paired = p !== null
    lines.push(p ? `cloud:    paired${p.pairedAt ? ` on ${p.pairedAt.slice(0, 10)}` : ''}. Whether the cloud answers isn't checked here: nothing is sent to it.` : `cloud:    not paired. \`freehand remarkable pair\` sets it up (code from ${PAIRING_URL}).`)
  } catch (e) {
    lines.push(`cloud:    ${(e as Error).message}`)
  }
  const desktop = findRemarkableDesktop(home)
  if (desktop) {
    const count = readdirSync(desktop).filter((f) => f.endsWith('.metadata')).length
    lines.push(`desktop:  found at ${desktop} (${count} documents and folders). Read, never written.`)
  } else {
    lines.push("desktop:  not found. Install reMarkable's desktop app, sign in and let it sync: notebooks and marks are read from its folder.")
  }
  const usb = new RemarkableUsb({ ...(io.fetch ? { fetch: io.fetch } : {}), timeoutMs: 3000 })
  lines.push(await usb.ping()
    ? `usb:      the tablet answers at ${usb.host}.`
    : `usb:      no answer at ${DEFAULT_USB_HOST}. Plug the tablet in, unlock it, and switch on Settings > Storage > USB web interface.`)
  const setting = sendSetting(io.config ?? DEFAULT_CONFIG)
  const route = setting ?? (paired ? 'cloud' : 'usb')
  lines.push(`sending:  \`freehand send\` will use the ${route === 'cloud' ? 'cloud' : 'cable'}${setting ? ' (settings.json says so)' : paired ? ' (this computer is paired)' : ' (this computer is not paired)'}.`)
  lines.push('Untested on a tablet: send one PDF first, and say what happened.')
  return lines
}

async function main(argv: readonly string[]): Promise<void> {
  const [command, ...rest] = argv
  if (command === undefined || command === '--help' || command === '-h') { console.log(notesOf(import.meta.url)); return }
  if (command === 'pair') {
    const given = readArgs(rest, { valued: ['--code'] })
    if (given.has('--help')) { console.log(notesOf(import.meta.url)); return }
    if (given.rest.length) throw new UsageError(`pair takes no "${given.rest[0]}": the code goes in --code, or at the prompt`)
    return pairMain(given.opt('--code'))
  }
  if (command === 'status') {
    const given = readArgs(rest, {})
    if (given.has('--help')) { console.log(notesOf(import.meta.url)); return }
    if (given.rest.length) throw new UsageError(`status takes no "${given.rest[0]}"`)
    for (const line of await statusLines()) console.log(line)
    return
  }
  throw new UsageError(`remarkable has pair and status, not "${command}"`)
}

if (import.meta.main) await runCommand('remarkable', () => main(process.argv.slice(2)), [Error])
