import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ANALYTICS, docsRules, inlineScriptHashes, problems, withDocsRules } from './csp.ts'

const page = '<script type="module" src="/docs/_astro/a.js"></script><script>(()=>1)()</script><script type="module">var a=1</script>'

test('only inline scripts are hashed, not ones with a src', () => {
  const hashes = inlineScriptHashes(page)
  assert.equal(hashes.length, 2)
  assert.ok(hashes.every((h) => /^'sha256-[A-Za-z0-9+/]+=*'$/.test(h)))
})

test('what the policy can\'t allow is reported', () => {
  assert.deepEqual(problems('<p style="x">fine</p>'), [])
  assert.deepEqual(problems('<style>a{}</style><a onclick="x()">'), ['an inline <style> element', 'an event-handler attribute'])
})

test('the docs policy allows scripts by hash and never by unsafe-inline', () => {
  const rules = docsRules(["'sha256-abc='"])
  assert.match(rules, /script-src 'self' 'wasm-unsafe-eval' 'sha256-abc='/)
  assert.doesNotMatch(rules.split('\n').find((l) => l.includes('Content-Security-Policy:'))!, /script-src[^;]*unsafe-inline/)
  assert.match(rules, /^ {2}! Content-Security-Policy$/m)
})

test('both policies let Cloudflare Web Analytics load and report, and nothing else from outside', () => {
  const outside = (policy: string): string[] => [...policy.matchAll(/https?:\/\/[^\s;]+/g)].map((m) => m[0]).sort()
  const allowed = [ANALYTICS.report, ANALYTICS.script].sort()
  const docs = docsRules(["'sha256-abc='"]).split('\n').find((l) => l.includes('Content-Security-Policy:'))!
  assert.deepEqual(outside(docs), allowed)
  const literal = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  assert.match(docs, new RegExp(`script-src [^;]*${literal(ANALYTICS.script)}(;|$)`))
  assert.match(docs, new RegExp(`connect-src 'self' ${literal(ANALYTICS.report)}(;|$)`))
  const headers = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'site', '_headers'), 'utf8')
  const landing = headers.slice(headers.indexOf('/*\n')).split('\n').find((l) => l.includes('Content-Security-Policy:'))!
  assert.deepEqual(outside(landing), allowed)
})

test('the block replaces itself in place and leaves the landing page\'s rules alone', () => {
  const landing = '/*\n  Content-Security-Policy: default-src \'self\'\n'
  const once = withDocsRules(landing, docsRules(["'sha256-one='"]))
  const twice = withDocsRules(once, docsRules(["'sha256-two='"]))
  assert.ok(once.startsWith(landing))
  assert.ok(twice.includes('sha256-two=') && !twice.includes('sha256-one='))
  assert.equal(twice.match(/# BEGIN docs policy/g)?.length, 1)
  assert.equal(withDocsRules(twice, docsRules(["'sha256-two='"])), twice)
})
