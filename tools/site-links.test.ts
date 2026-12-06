import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// The landing page offers Ask Agent at freehand.sh/ask-agent, a redirect to the newest release's
// page, and freehand.sh/ask-agent.snplg goes straight to its file. Both, and the version the page
// names, are written by npm run docs:generate from versionName; this fails if they were edited by hand.
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const { versionName } = JSON.parse(read('ask-agent/PluginConfig.json')) as { versionName: string }

const redirect = (from: string) => {
  const line = read('site/_redirects').split('\n').find((l) => l.startsWith(`${from} `))
  assert.ok(line, `site/_redirects has no ${from} line`)
  return line.split(/\s+/)[1]
}
const release = `https://github.com/savdevarney/freehand/releases`

test('the plugin link points at the current Ask Agent release page', () => {
  assert.equal(redirect('/ask-agent'), `${release}/tag/ask-agent-v${versionName}`)
})

test('the plugin file link points at the current Ask Agent release file', () => {
  assert.equal(redirect('/ask-agent.snplg'), `${release}/download/ask-agent-v${versionName}/AskAgent.snplg`)
})

test('the landing page names the current Ask Agent version', () => {
  assert.match(read('site/index.html'), new RegExp(`<span class="version">${versionName.replaceAll('.', '\\.')}</span>`))
})
