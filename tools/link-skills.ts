#!/usr/bin/env node
/**
 * Makes Freehand's skills available to your AI agent by linking each skill folder into the
 * agent's skills directory (Claude Code: ~/.claude/skills; pass another with --to <dir>).
 * Links, not copies, so a `git pull` here updates the skills too.
 *
 *   node tools/link-skills.ts [--to <skills dir>]
 */
import { existsSync, mkdirSync, lstatSync, symlinkSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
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
  symlinkSync(join(root, 'skills', dir), target, 'dir')
  console.log(`${name}: linked ${target} -> ${join(root, 'skills', dir)}`)
}
