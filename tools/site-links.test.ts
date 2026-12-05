import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// The landing page offers Ask Agent at freehand.sh/ask-agent.snplg, a redirect to one release's
// file. A new release changes versionName, and this fails until the redirect and the page follow.
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const { versionName } = JSON.parse(read('ask-agent/PluginConfig.json')) as { versionName: string }

test('the plugin download link points at the current Ask Agent release', () => {
  const line = read('site/_redirects').split('\n').find((l) => l.startsWith('/ask-agent.snplg '))
  assert.ok(line, 'site/_redirects has no /ask-agent.snplg line')
  assert.equal(line.split(/\s+/)[1], `https://github.com/savdevarney/freehand/releases/download/ask-agent-v${versionName}/AskAgent.snplg`)
})

test('the landing page names the current Ask Agent version', () => {
  assert.match(read('site/index.html'), new RegExp(`<span class="version">${versionName.replaceAll('.', '\\.')}</span>`))
})
