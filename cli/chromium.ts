/**
 * The browser Freehand prints with: Playwright's headless Chromium. It isn't part of the package:
 * it is downloaded once (about 100 MB) into Playwright's own cache, by `freehand init` or
 * `freehand init --chromium`.
 */
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { chromium } from 'playwright'

export const CHROMIUM_MISSING = "Freehand prints with Chromium, and it isn't installed yet. `freehand init --chromium` installs it (about 100 MB, once)."

/** Whether a launch failed because Chromium was never downloaded, and not for some other reason. */
export function chromiumIsMissing(e: unknown): boolean {
  return e instanceof Error && /Executable doesn't exist/.test(e.message)
}

/** Whether Chromium is on this computer and starts. Starting it is the only check that knows which build a launch uses. */
export async function chromiumReady(): Promise<boolean> {
  try {
    await (await chromium.launch()).close()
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
