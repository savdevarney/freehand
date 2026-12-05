/**
 * Keeps the docs' Content-Security-Policy in site/_headers matched to what the docs actually ship.
 *
 * The landing page's policy is strict: no inline script or style at all. Starlight's pages carry a
 * few small inline scripts (the sidebar's memory, the search shortcut, and the like), so /docs/*
 * gets a policy of its own that allows each of those scripts by its hash, and nothing else inline.
 * The hashes change only when Starlight does, so they live in site/_headers, between two marker
 * lines, and this script rewrites that block from the built pages.
 *
 *   node scripts/csp.ts            rewrite the block from site/docs (runs after every docs build)
 *   node scripts/csp.ts --check    exit 1 if the block doesn't match (CI)
 *
 * It fails, too, if the docs ever ship something the policy can't allow: an inline <style> element
 * or an event-handler attribute.
 */
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const BEGIN = '# BEGIN docs policy (docs-site/scripts/csp.ts writes this block)'
const END = '# END docs policy'

/**
 * Cloudflare Web Analytics, the one thing here from somewhere else. Cloudflare adds its script to a
 * page as it serves it (it is turned on in the dashboard), so the policy has to name the script's
 * host and the address it reports a visit to. The landing page's policy, in site/_headers, names
 * the same two.
 */
export const ANALYTICS = { script: 'https://static.cloudflareinsights.com', report: 'https://cloudflareinsights.com' }

/** Every .html file under a folder. */
export function htmlFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? htmlFiles(join(dir, e.name)) : e.name.endsWith('.html') ? [join(dir, e.name)] : []))
}

/** The CSP hash of each inline <script> in a page: the ones with no src. */
export function inlineScriptHashes(html: string): string[] {
  const hashes: string[] = []
  for (const m of html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)) {
    hashes.push(`'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`)
  }
  return hashes
}

/** What the policy can't allow, found in a page. */
export function problems(html: string): string[] {
  return [/<style[\s>]/.test(html) && 'an inline <style> element', /\son[a-z]+="/.test(html) && 'an event-handler attribute'].filter((p): p is string => !!p)
}

/** The /docs/* rules: the header values for a docs build with these script hashes. */
export function docsRules(hashes: readonly string[]): string {
  const policy = [
    "default-src 'self'",
    `script-src 'self' 'wasm-unsafe-eval' ${hashes.join(' ')} ${ANALYTICS.script}`, // 'wasm-unsafe-eval': Pagefind's search runs as WebAssembly
    `connect-src 'self' ${ANALYTICS.report}`,
    "style-src 'self'",
    "style-src-attr 'unsafe-inline'", // Starlight sizes icons with style="" attributes; attributes only, never <style> elements
    "img-src 'self' data:", // the code blocks' copy button and frame dots are data: images
    "font-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'none'",
  ].join('; ')
  return [
    BEGIN,
    '# The landing page keeps the strict policy under /*. Here it is replaced, not added to: two policies',
    '# would both have to pass, and Starlight\'s inline scripts could not.',
    '/docs/*',
    '  ! Content-Security-Policy',
    `  Content-Security-Policy: ${policy}`,
    '',
    '/docs/_astro/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    END,
  ].join('\n')
}

/** A _headers file with its docs block replaced (or added at the end). */
export function withDocsRules(headers: string, rules: string): string {
  const start = headers.indexOf(BEGIN)
  const end = headers.indexOf(END)
  if (start >= 0 && end > start) return headers.slice(0, start) + rules + headers.slice(end + END.length)
  return `${headers.trimEnd()}\n\n${rules}\n`
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const pages = htmlFiles(join(repo, 'site', 'docs'))
  const hashes = new Set<string>()
  const found: string[] = []
  for (const page of pages) {
    const html = readFileSync(page, 'utf8')
    inlineScriptHashes(html).forEach((h) => hashes.add(h))
    problems(html).forEach((p) => found.push(`${page.slice(repo.length + 1)} has ${p}`))
  }
  if (found.length) {
    console.error(`The docs ship something their Content-Security-Policy can't allow:\n${found.map((f) => `  ${f}`).join('\n')}`)
    process.exit(1)
  }
  const file = join(repo, 'site', '_headers')
  const current = readFileSync(file, 'utf8')
  const next = withDocsRules(current, docsRules([...hashes].sort()))
  if (process.argv.includes('--check')) {
    if (next !== current) { console.error('site/_headers has stale docs hashes. Run `npm run docs` and commit it.'); process.exit(1) }
  } else if (next !== current) {
    writeFileSync(file, next)
    console.log(`csp: updated the docs policy in site/_headers (${hashes.size} inline scripts)`)
  }
}
