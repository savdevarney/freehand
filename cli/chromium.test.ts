import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Browser, LaunchOptions } from 'playwright'
import { findBrowser, launchBrowser } from './chromium.ts'

const browser = {} as Browser
const OWN = "browserType.launch: Executable doesn't exist at /cache/chromium_headless_shell-1/headless_shell"
const gone = (channel: string): string => `browserType.launch: Chromium distribution '${channel}' is not found at /Applications/x`

/** A computer with these browsers: 'own' is Freehand's Chromium. `tried` is what was started, in order. */
function computer(...has: string[]) {
  const tried: string[] = []
  const launch = async (o: LaunchOptions): Promise<Browser> => {
    const name = o.channel ?? 'own'
    tried.push(name)
    assert.equal(o.chromiumSandbox, process.env.FREEHAND_CHROMIUM_SANDBOX !== 'off', 'the sandbox is on, whichever browser it is')
    if (!has.includes(name)) throw new Error(name === 'own' ? OWN : gone(name))
    return browser
  }
  return { tried, launch, install: async () => { tried.push('download'); has.push('own'); return 0 } }
}

test("Freehand's own Chromium is used before a browser the person has", async () => {
  const c = computer('own', 'chrome')
  assert.equal(await launchBrowser(c.launch, c.install), browser)
  assert.deepEqual(c.tried, ['own'])
})

test('without it, Chrome prints, then Edge, and nothing is downloaded', async () => {
  const chrome = computer('chrome', 'msedge')
  await launchBrowser(chrome.launch, chrome.install)
  assert.deepEqual(chrome.tried, ['own', 'chrome'])
  const edge = computer('msedge')
  await launchBrowser(edge.launch, edge.install)
  assert.deepEqual(edge.tried, ['own', 'chrome', 'msedge'])
})

test('with no browser at all, Freehand downloads its own and prints with it', async () => {
  const c = computer()
  assert.equal(await findBrowser(c.launch), null)
  c.tried.length = 0
  assert.equal(await launchBrowser(c.launch, c.install), browser)
  assert.deepEqual(c.tried, ['own', 'chrome', 'msedge', 'download', 'own'])
})

test('a download that fails says how to try again', async () => {
  const c = computer()
  await assert.rejects(launchBrowser(c.launch, async () => 1), /freehand init --chromium/)
})

test('a sandbox that cannot start stops there, and no other browser is tried', async () => {
  const tried: unknown[] = []
  const launch = async (o: LaunchOptions): Promise<Browser> => { tried.push(o.channel); throw new Error('No usable sandbox!') }
  await assert.rejects(launchBrowser(launch, async () => 0), /No usable sandbox/)
  assert.equal(tried.length, 1)
})
