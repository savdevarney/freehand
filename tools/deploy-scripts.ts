#!/usr/bin/env node
/**
 * Puts Freehand's Apps Scripts into your Google account with clasp: the same code you'd paste.
 *
 *   npx clasp login                          once, on your computer (opens a browser)
 *   node tools/deploy-scripts.ts --create    first time: makes the projects in your account, then pushes
 *   node tools/deploy-scripts.ts             later: pushes the current code (npm run scripts:push)
 *   node tools/deploy-scripts.ts --auth <file>   in CI, with a saved ~/.clasprc.json (.github/workflows/deploy-script.yml)
 *
 * A script's ID comes from its environment variable (CI) or from the .clasp.json that --create
 * wrote beside it (your computer; gitignored). A script with neither is skipped, so google-doc-images
 * stays optional. Pushing replaces the code and manifest only: script properties, triggers and the
 * panel's test install are kept. One-time, in the Google account: turn on the Apps Script API at
 * script.google.com/home/usersettings. Prefer to paste? See script/README.md.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const create = args.includes('--create')
const authIndex = args.indexOf('--auth')
const auth = authIndex >= 0 ? ['--auth', args[authIndex + 1]] : []

const SCRIPTS = [
  { title: 'freehand', dir: 'script/dist', idEnv: 'FREEHAND_SCRIPT_ID', build: true },
  { title: 'google-doc-images', dir: 'skills/google-doc-images/apps-script', idEnv: 'GOOGLE_DOC_IMAGES_SCRIPT_ID', build: false },
]

const clasp = (cwd: string, ...rest: string[]): void => {
  execFileSync('npx', ['--no-install', 'clasp', ...auth, ...rest], { cwd, stdio: 'inherit' })
}

/**
 * The manifests ship in UTC, so nobody inherits another person's time zone. SCRIPT_TIME_ZONE (a
 * repository variable in CI) sets the pushed script's own; the manifest on disk is put back after.
 * The person's settings.json timeZone, when present, still wins for dates.
 */
function pushWithZone(dir: string, push: () => void): void {
  const zone = process.env.SCRIPT_TIME_ZONE
  const file = join(dir, 'appsscript.json')
  if (!zone) return push()
  const original = readFileSync(file, 'utf8')
  writeFileSync(file, JSON.stringify({ ...JSON.parse(original), timeZone: zone }, null, 2) + '\n')
  try { push() } finally { writeFileSync(file, original) }
}

execFileSync('node', ['script/build.ts'], { cwd: root, stdio: 'inherit' })
let failed = false
for (const s of SCRIPTS) {
  const dir = join(root, s.dir)
  const claspFile = join(dir, '.clasp.json')
  const fromEnv = process.env[s.idEnv]
  if (fromEnv) writeFileSync(claspFile, JSON.stringify({ scriptId: fromEnv, rootDir: '.' }) + '\n')
  try {
    if (!existsSync(claspFile)) {
      if (!create) { console.log(`${s.title}: skipped (no ${s.idEnv} and no ${s.dir}/.clasp.json; run with --create, or paste it)`); continue }
      if (!s.build && s.title === 'google-doc-images' && !args.includes('--with-images')) {
        console.log(`${s.title}: skipped (optional; add --with-images to create it too)`)
        continue
      }
      clasp(dir, 'create-script', '--type', 'standalone', '--title', s.title, '--rootDir', '.')
    }
    pushWithZone(dir, () => clasp(dir, 'push', '--force'))
    const id = JSON.parse(readFileSync(claspFile, 'utf8')).scriptId
    console.log(`${s.title}: pushed to https://script.google.com/d/${id}/edit`)
  } catch (e) {
    failed = true
    console.error(`${s.title}: ${e instanceof Error ? e.message : String(e)}`)
  }
}
if (failed) process.exit(1)
