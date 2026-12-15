#!/usr/bin/env node
/**
 * Checks a freehand settings.json before it goes into Drive, so a typo is caught here and not as a
 * script error a minute later.
 *
 * A folder is named by its path from the top of the drive ("folder"), by its Drive ID ("folderId"),
 * or both. On a computer the path is what's used, so the file `freehand init` writes has paths
 * only. The freehand script needs the IDs: it says so itself when one is missing.
 *
 *   node skills/setup/check-settings.ts <settings.json>    prints "ok" or one line per problem, exits 1 on problems
 */
import { readFileSync } from 'node:fs'
import { PAGE_WORDS, readPage, type OwnPresets } from '../../src/core.ts'

/** The folders the freehand script needs, and the ones the skills use when they're there. */
const REQUIRED = ['proofs', 'copies', 'sent'] as const
const OPTIONAL = ['documents', 'inbox', 'notebooks'] as const

/** A Drive id is the last part of a folder's address: letters, digits, - and _, about 33 characters. */
const DRIVE_ID = /^[A-Za-z0-9_-]{20,}$/

/** A time zone name the platform knows (IANA), as Apps Script and Intl both take. */
function validZone(z: unknown): boolean {
  if (typeof z !== 'string' || !z) return false
  try { new Intl.DateTimeFormat('en', { timeZone: z }); return true } catch { return false }
}

export function checkSettings(raw: unknown): string[] {
  const problems: string[] = []
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return ['settings must be a JSON object']
  const s = raw as Record<string, unknown>
  if (s.freehand !== 1) problems.push('"freehand" must be 1 (the settings format)')
  if (typeof s.tablet !== 'string' || !s.tablet) problems.push('"tablet" must name the e-ink device, for example "supernote"')
  if (s.timeZone !== undefined && !validZone(s.timeZone)) problems.push('"timeZone" must be a time zone name, for example "Europe/Paris"')

  const folder = (key: string, required: boolean) => {
    const v = s[key]
    if (v === undefined) {
      if (required) problems.push(`"${key}" is missing: { "folder": "<path in Drive>", "folderId": "<id>" }`)
      return
    }
    if (typeof v !== 'object' || v === null || Array.isArray(v)) { problems.push(`"${key}" must be { "folder", "folderId" }`); return }
    const f = v as Record<string, unknown>
    if (f.folder === undefined && f.folderId === undefined) problems.push(`"${key}" needs a "folder" (its path from the top of the drive), a "folderId", or both`)
    if (f.folderId !== undefined && (typeof f.folderId !== 'string' || !DRIVE_ID.test(f.folderId))) {
      problems.push(`"${key}.folderId" doesn't look like a Drive folder id (the last part of the folder's address)`)
    }
    if (f.folder !== undefined && (typeof f.folder !== 'string' || !f.folder)) problems.push(`"${key}.folder" must be a path, as text`)
  }
  REQUIRED.forEach((k) => folder(k, true))
  OPTIONAL.forEach((k) => folder(k, false))

  if (s.remarkable !== undefined) {
    const r = s.remarkable as Record<string, unknown> | null
    if (typeof r !== 'object' || r === null || Array.isArray(r) || (r.send !== undefined && r.send !== 'cloud' && r.send !== 'usb')) {
      problems.push('"remarkable" must be { "send": "cloud" } or { "send": "usb" }: how a reMarkable is sent to')
    }
  }
  if (s.pages !== undefined) {
    const p = s.pages as Record<string, unknown> | null
    if (typeof p !== 'object' || p === null || typeof p.state !== 'string' || typeof p.notes !== 'string') {
      problems.push('"pages" must be { "state": "<state folder>", "notes": "<where notes go>" }')
    }
  }
  // The page: your usual one in words ("study left"), and presets of your own ({"recipe": "article huge"}).
  let own: OwnPresets = {}
  if (s.presets !== undefined) {
    const p = s.presets as Record<string, unknown> | null
    if (typeof p !== 'object' || p === null || Array.isArray(p) || Object.values(p).some((v) => typeof v !== 'string')) {
      problems.push('"presets" must be names and their page words: { "recipe": "article huge" }')
    } else {
      own = p as Record<string, string>
      for (const name of Object.keys(own)) {
        if (PAGE_WORDS.includes(name.toLowerCase())) problems.push(`"presets.${name}" is already a page word; pick another name`)
        else if (/[\s,]/.test(name) || name !== name.toLowerCase()) problems.push(`"presets.${name}" must be one lowercase word`)
        else try { readPage(name, own) } catch (e) { problems.push(`"presets.${name}": ${(e as Error).message}`) }
      }
    }
  }
  if (s.page !== undefined) {
    if (typeof s.page !== 'string') problems.push('"page" must be page words, as text: "study left"')
    else try { readPage(s.page, own) } catch (e) { problems.push(`"page": ${(e as Error).message}`) }
  }
  const ids = [...REQUIRED, ...OPTIONAL].map((k) => (s[k] as { folderId?: string } | undefined)?.folderId).filter(Boolean)
  if (new Set(ids).size !== ids.length) problems.push('two settings point at the same folder: proofs, copies and sent should each have their own')
  return problems
}

if (import.meta.main) {
  const file = process.argv[2]
  if (!file) {
    console.error('usage: node skills/setup/check-settings.ts <settings.json>')
    process.exit(2)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'))
  } catch (e) {
    console.error(`not valid JSON: ${e instanceof Error ? e.message : String(e)}`)
    process.exit(1)
  }
  const problems = checkSettings(parsed)
  if (problems.length) {
    problems.forEach((p) => console.error(p))
    process.exit(1)
  }
  console.log('ok')
}
