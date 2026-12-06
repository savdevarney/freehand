#!/usr/bin/env node
/**
 * Give your AI agent Freehand's skills: sending, applying a proof's marks, reading notebook pages
 * and the rest. Each skill is a folder of plain instructions; this links every one into the
 * agent's skills folder (Claude Code: ~/.claude/skills; another agent's with --to <dir>).
 *
 *   node cli/skills.ts [--to <skills dir>]
 *
 * Links, not copies, so the skills move on when Freehand does: with `npm install -g` again, or a
 * `git pull` in a clone. A folder of that name that isn't a link is left alone. It works the same
 * from an installed copy and from a clone, and needs nothing but the files.
 */
import { existsSync, mkdirSync, lstatSync, readFileSync, symlinkSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { source } from '../src/where.ts'

if (process.argv.includes('-h') || process.argv.includes('--help')) {
  console.log((/\/\*\*\n([\s\S]*?)\n \*\//.exec(readFileSync(fileURLToPath(import.meta.url), 'utf8'))?.[1] ?? '').replace(/^ \* ?/gm, ''))
  process.exit(0)
}
const i = process.argv.indexOf('--to')
const to = resolve(i >= 0 ? process.argv[i + 1] : join(homedir(), '.claude', 'skills'))
const SKILLS: Record<string, string> = { 'freehand-send': 'send', 'freehand-convert': 'convert', 'freehand-apply': 'apply', 'freehand-read': 'read', 'freehand-setup': 'setup', 'freehand-adapt': 'adapt', 'google-doc-images': 'google-doc-images' }

mkdirSync(to, { recursive: true })
for (const [name, dir] of Object.entries(SKILLS)) {
  const target = join(to, name)
  if (existsSync(target) || (() => { try { return lstatSync(target).isSymbolicLink() } catch { return false } })()) {
    if (!lstatSync(target).isSymbolicLink()) { console.log(`${name}: ${target} exists and isn't a link; left alone`); continue }
    unlinkSync(target)
  }
  symlinkSync(source(join('skills', dir)), target, 'dir')
  console.log(`${name}: linked ${target} -> ${source(join('skills', dir))}`)
}
