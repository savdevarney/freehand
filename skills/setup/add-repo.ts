#!/usr/bin/env node
/**
 * Add Send to paper to a repo: writes paper.yml (if it has none) and the small workflow that calls
 * Freehand's shared one, into a local checkout. It commits nothing: the agent commits the way that
 * repo wants (a pull request, or straight to main), then adds the repo to freehand/repos.json in
 * Drive and asks the script whether it can reach it (skills/setup/SKILL.md, "Add a repo").
 *
 *   node skills/setup/add-repo.ts <checkout> [--time-zone America/Los_Angeles] [--branch main] [--force]
 *
 * Prints one JSON line: { repo, owner, wrote: [...], kept: [...] }. An existing paper.yml is never
 * changed; an existing workflow is kept unless --force.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const EXAMPLE = join(here, '..', 'send', 'paper.example.yml')
export const WORKFLOW = '.github/workflows/send-to-paper.yml'

/** owner/name from a git remote URL, ssh or https. */
export function slugOf(remote: string): string {
  const m = /github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(remote.trim())
  if (!m) throw new Error(`not a GitHub remote: ${remote}`)
  return `${m[1]}/${m[2]}`
}

/** The caller workflow: Freehand's example, with this repo's branch and the person's time zone. */
export function callerFor(example: string, o: { timeZone?: string; branch?: string }): string {
  let s = example
  if (o.branch && o.branch !== 'main') s = s.replace('branches: [main]', `branches: [${o.branch}]`)
  if (o.timeZone) s = s.replace(/time-zone: \$\{\{ vars\.FREEHAND_TIME_ZONE \|\| 'UTC' \}\}/, `time-zone: ${o.timeZone}`)
  return s
}

export function paperTemplate(name: string): string {
  return `# What in this repo goes to paper: reading copies kept current on the e-ink device, and proofs to
# mark up by hand. Push a change here and Send to paper (.github/workflows/send-to-paper.yml) does
# the rest. The whole format: skills/send/SKILL.md in Freehand, "A git repo".

# Reading copies, rewritten in place whenever the file changes; marks on them become notes.
#   - docs/**/*.md
#   - {glob: docs/research/*.md, folder: study/${name}}
copies: []

# Where copies go, under the device's documents folder (default: the copies folder in settings.json).
# folder: study/${name}

# Proofs to send: one round each, and the line is taken off once it's sent.
#   - docs/plan.md
#   - {file: docs/plan.md, title: "${name} launch plan"}
proofs: []

# How a proof's edits come back: pull-request, or main.
edits: pull-request
`
}

function main(): void {
  const args = process.argv.slice(2)
  const opt = (n: string): string | undefined => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined)
  const dir = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--') && args[i - 1] !== '--force'))
  if (!dir || !existsSync(join(dir, '.git'))) {
    console.error('usage: node skills/setup/add-repo.ts <checkout> [--time-zone <zone>] [--branch <branch>] [--force]')
    process.exit(2)
  }
  const root = resolve(dir)
  const repo = slugOf(execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: root, encoding: 'utf8' }))
  const wrote: string[] = []
  const kept: string[] = []
  if (existsSync(join(root, 'paper.yml'))) kept.push('paper.yml')
  else { writeFileSync(join(root, 'paper.yml'), paperTemplate(repo.split('/')[1])); wrote.push('paper.yml') }
  if (existsSync(join(root, WORKFLOW)) && !args.includes('--force')) kept.push(WORKFLOW)
  else {
    mkdirSync(join(root, dirname(WORKFLOW)), { recursive: true })
    writeFileSync(join(root, WORKFLOW), callerFor(readFileSync(EXAMPLE, 'utf8'), { timeZone: opt('--time-zone'), branch: opt('--branch') }))
    wrote.push(WORKFLOW)
  }
  console.log(JSON.stringify({ repo, owner: repo.split('/')[0], wrote, kept }))
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main()
