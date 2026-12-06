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
import { readArgs, UsageError } from '../../src/args.ts'
import { notesOf, runCommand } from '../../src/command.ts'
import { source } from '../../src/where.ts'

const EXAMPLE = source('skills/send/paper.example.yml')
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
  const given = readArgs(process.argv.slice(2), { valued: ['--time-zone', '--branch'], flags: ['--force'] })
  if (given.has('--help')) { console.log(notesOf(import.meta.url)); return }
  const opt = given.opt
  const dir = given.rest[0]
  if (!dir || !existsSync(join(dir, '.git'))) throw new UsageError(dir ? `${dir} isn't a git checkout` : 'name the checkout of the repo to add')
  const root = resolve(dir)
  let origin: string
  try { origin = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }) } catch {
    throw new Error(`${root} has no origin remote: add-repo sets a repo up for GitHub Actions, so it needs the repo to be on GitHub`)
  }
  const repo = slugOf(origin)
  const wrote: string[] = []
  const kept: string[] = []
  if (existsSync(join(root, 'paper.yml'))) kept.push('paper.yml')
  else { writeFileSync(join(root, 'paper.yml'), paperTemplate(repo.split('/')[1])); wrote.push('paper.yml') }
  if (existsSync(join(root, WORKFLOW)) && !given.has('--force')) kept.push(WORKFLOW)
  else {
    mkdirSync(join(root, dirname(WORKFLOW)), { recursive: true })
    writeFileSync(join(root, WORKFLOW), callerFor(readFileSync(EXAMPLE, 'utf8'), { timeZone: opt('--time-zone'), branch: opt('--branch') }))
    wrote.push(WORKFLOW)
  }
  console.log(JSON.stringify({ repo, owner: repo.split('/')[0], wrote, kept }))
}

if (import.meta.main) await runCommand('add-repo', main, [Error])
