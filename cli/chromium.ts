/**
 * The browser Freehand prints with. The first of these that is on this computer:
 *
 *   1. Freehand's own: Playwright's headless Chromium, about 100 MB in Playwright's own cache.
 *      `freehand init --chromium` gets it. Each version of Playwright starts one build of it only.
 *   2. Google Chrome, then Microsoft Edge, started with an empty profile: never the person's own
 *      tabs, sign-ins or cookies.
 *
 * With none of them, Freehand downloads its own the first time it prints.
 */
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { chromium, type Browser, type LaunchOptions } from 'playwright'

export const SANDBOX_FAILED = "Chromium's sandbox could not start on this computer. The sandbox keeps a web page from reaching your files if the page breaks out of the browser. To print without it, set FREEHAND_CHROMIUM_SANDBOX=off, and then send only pages and files you trust."

const INSTALL_FAILED = "Chromium, the browser Freehand prints with, didn't install (what went wrong is above). `freehand init --chromium` tries again; installing Google Chrome works too."

/** The browsers a person may already have, by Playwright's names for them. */
const INSTALLED = ['chrome', 'msedge'] as const

type Launch = (options: LaunchOptions) => Promise<Browser>
const playwrightLaunch: Launch = (options) => chromium.launch(options)

/**
 * Starts one browser with its own sandbox on. Playwright leaves the sandbox off unless asked, which
 * would let a hostile web page that breaks the renderer act as you. FREEHAND_CHROMIUM_SANDBOX=off
 * is for a computer where the sandbox can't start (some Linux setups, a CI runner).
 */
async function start(launch: Launch, options: LaunchOptions = {}): Promise<Browser> {
  const sandbox = process.env.FREEHAND_CHROMIUM_SANDBOX !== 'off'
  try {
    return await launch({ ...options, chromiumSandbox: sandbox })
  } catch (e) {
    if (sandbox && e instanceof Error && !isMissing(e) && /sandbox/i.test(e.message)) throw new Error(`${SANDBOX_FAILED}\n\n${e.message}`)
    throw e
  }
}

/** Whether a launch failed because that browser isn't on this computer, and not for some other reason. */
function isMissing(e: unknown): boolean {
  return e instanceof Error && /Executable doesn't exist|distribution '[^']+' is not found|is not supported on/i.test(e.message)
}

/** Starts the first browser on this computer that Freehand can print with, or null when there is none. */
export async function findBrowser(launch: Launch = playwrightLaunch): Promise<Browser | null> {
  for (const options of [{}, ...INSTALLED.map((channel) => ({ channel }))]) {
    try { return await start(launch, options) } catch (e) { if (!isMissing(e)) throw e }
  }
  return null
}

/** Starts the browser Freehand prints with, downloading Freehand's own first when there is none. */
export async function launchBrowser(launch: Launch = playwrightLaunch, install: () => Promise<number> = installChromium): Promise<Browser> {
  const found = await findBrowser(launch)
  if (found) return found
  console.error('Getting Chromium, the browser Freehand prints with (about 100 MB, once)...')
  if (await install() !== 0) throw new Error(INSTALL_FAILED)
  return await start(launch)
}

/** Whether a browser Freehand can print with is on this computer. Starting it is the only check that knows. */
export async function browserReady(): Promise<boolean> {
  const browser = await findBrowser()
  await browser?.close()
  return browser !== null
}

/** Whether Freehand's own Chromium is here, whatever other browsers there are. */
export async function chromiumReady(): Promise<boolean> {
  try {
    await (await start(playwrightLaunch)).close()
    return true
  } catch (e) {
    if (isMissing(e)) return false
    throw e
  }
}

/**
 * Downloads headless Chromium with Playwright's own installer. Resolves to its exit code. Its
 * progress goes to stderr, because what a command prints on stdout is read by other programs.
 */
export function installChromium(): Promise<number> {
  const cli = join(dirname(createRequire(import.meta.url).resolve('playwright/package.json')), 'cli.js')
  return new Promise((done, fail) => {
    spawn(process.execPath, [cli, 'install', 'chromium', '--only-shell'], { stdio: ['ignore', 2, 2] }).on('error', fail).on('close', (code) => done(code ?? 1))
  })
}
