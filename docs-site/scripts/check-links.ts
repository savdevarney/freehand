/**
 * Fails if a link or picture inside the built docs points at a page, file or heading that isn't
 * there. Links start with /docs/ because the docs sit at a fixed address (astro.config.ts, base).
 *
 *   node scripts/check-links.ts    after a docs build
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { htmlFiles } from './csp.ts'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const site = join(repo, 'site')
const pages = htmlFiles(join(site, 'docs'))
const idsOf = new Map<string, Set<string>>()

/** The file a /docs/... address is served from, or null. */
function fileFor(path: string): string | null {
  const file = join(site, path)
  if (path.endsWith('/')) return existsSync(join(file, 'index.html')) ? join(file, 'index.html') : null
  return existsSync(file) ? file : null
}

function ids(file: string): Set<string> {
  let found = idsOf.get(file)
  if (!found) idsOf.set(file, (found = new Set([...readFileSync(file, 'utf8').matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]))))
  return found
}

const broken: string[] = []
for (const page of pages) {
  const html = readFileSync(page, 'utf8')
  for (const [, , raw] of html.matchAll(/\s(href|src)="(\/docs\/[^"]*)"/g)) {
    const [pathAndQuery, hash] = raw.split('#')
    const path = pathAndQuery.split('?')[0]
    const file = fileFor(path)
    if (!file) broken.push(`${page.slice(site.length)}: ${raw} (no such page or file)`)
    else if (hash && file.endsWith('.html') && !ids(file).has(hash)) broken.push(`${page.slice(site.length)}: ${raw} (no such heading)`)
  }
}

if (broken.length) {
  console.error(`Broken links in the docs:\n${[...new Set(broken)].map((b) => `  ${b}`).join('\n')}`)
  process.exit(1)
}
console.log(`docs: ${pages.length} pages, every /docs/ link and picture resolves`)
