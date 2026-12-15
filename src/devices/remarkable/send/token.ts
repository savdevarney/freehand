/**
 * Where the reMarkable cloud's device token lives: ~/.freehand/remarkable.json, readable by the
 * person alone (mode 0600). Only `pair` writes it. The token is a password for the person's whole
 * reMarkable account, so it is never logged, never printed and never put in an error message; the
 * functions here return where it is, not what it is. ~/.rmapi (another tool's file) is never read.
 *
 * Library code never asks anything: the one-time code comes in as an argument.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { RemarkableCloud, registerDevice, type CloudOptions } from './cloud.ts'

export interface Pairing { deviceToken: string; pairedAt: string }

export const tokenPath = (home = homedir()): string => join(home, '.freehand', 'remarkable.json')

/**
 * Trades a one-time code (from https://my.remarkable.com/device/desktop/connect) for a device token
 * and saves it. Returns where it was saved, never the token.
 */
export async function pair(code: string, opts: Pick<CloudOptions, 'fetch' | 'authHost'> & { file?: string; now?: () => Date } = {}): Promise<string> {
  const file = opts.file ?? tokenPath()
  const deviceToken = await registerDevice(code, opts)
  const saved: Pairing = { deviceToken, pairedAt: (opts.now ?? (() => new Date()))().toISOString() }
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  // A temporary file that is already 0600, then moved into place: the token is never in a file others can read.
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(saved) + '\n', { mode: 0o600, flag: 'w' })
  chmodSync(tmp, 0o600) // a umask can only remove bits, but say it anyway
  renameSync(tmp, file)
  return file
}

/** The saved pairing, or null if there is none. A file that can't be read says so without quoting it. */
export function readPairing(file = tokenPath()): Pairing | null {
  if (!existsSync(file)) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    throw new Error(`${file} can't be read as a reMarkable pairing; pair again to replace it`)
  }
  const p = parsed as Partial<Pairing> | null
  if (!p || typeof p.deviceToken !== 'string' || !p.deviceToken) throw new Error(`${file} has no device token; pair again to replace it`)
  return { deviceToken: p.deviceToken, pairedAt: String(p.pairedAt ?? '') }
}

/** A cloud client from the saved pairing. */
export function cloudFromPairing(opts: Omit<CloudOptions, 'deviceToken'> & { file?: string } = {}): RemarkableCloud {
  const p = readPairing(opts.file)
  if (!p) throw new Error('this computer is not paired with a reMarkable account yet: pair first with a one-time code from https://my.remarkable.com/device/desktop/connect')
  return new RemarkableCloud({ ...opts, deviceToken: p.deviceToken })
}
