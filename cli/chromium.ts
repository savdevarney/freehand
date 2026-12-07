/**
 * The browser Freehand prints with: Playwright's headless Chromium. It isn't part of the package:
 * it is downloaded once (about 100 MB) into Playwright's own cache, by `freehand init` or
 * `freehand init --chromium`.
 */
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { chromium, type Browser } from 'playwright'

export const CHROMIUM_MISSING = "Freehand prints with Chromium, and it isn't installed yet. `freehand init --chromium` installs it (about 100 MB, once)."

export const SANDBOX_FAILED = "Chromium's sandbox could not start on this computer. The sandbox keeps a web page from reaching your files if the page breaks out of the browser. To print without it, set FREEHAND_CHROMIUM_SANDBOX=off, and then send only pages and files you trust."

/**
 * Starts Chromium with its own sandbox on. Playwright leaves the sandbox off unless asked, which
 * would let a hostile web page that breaks the renderer act as you. FREEHAND_CHROMIUM_SANDBOX=off
 * is for a computer where the sandbox can't start (some Linux setups, a CI runner).
 */
export async function launchChromium(): Promise<Browser> {
  const sandbox = process.env.FREEHAND_CHROMIUM_SANDBOX !== 'off'
  try {
    return await chromium.launch({ chromiumSandbox: sandbox })
  } catch (e) {
    if (sandbox && e instanceof Error && !chromiumIsMissing(e) && /sandbox/i.test(e.message)) throw new Error(`${SANDBOX_FAILED}\n\n${e.message}`)
    throw e
  }
}

/** Whether a launch failed because Chromium was never downloaded, and not for some other reason. */
export function chromiumIsMissing(e: unknown): boolean {
  return e instanceof Error && /Executable doesn't exist/.test(e.message)
}

/** Whether Chromium is on this computer and starts. Starting it is the only check that knows which build a launch uses. */
export async function chromiumReady(): Promise<boolean> {
  try {
    await (await launchChromium()).close()
    return true
  } catch (e) {
    if (chromiumIsMissing(e)) return false
    throw e
  }
}

/** Downloads headless Chromium with Playwright's own installer, showing its progress. Resolves to its exit code. */
export function installChromium(): Promise<number> {
  const cli = join(dirname(createRequire(import.meta.url).resolve('playwright/package.json')), 'cli.js')
  return new Promise((done, fail) => {
    spawn(process.execPath, [cli, 'install', 'chromium', '--only-shell'], { stdio: 'inherit' }).on('error', fail).on('close', (code) => done(code ?? 1))
  })
}
