import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromiumReady } from '../../cli/chromium.ts'

const ready = await chromiumReady()

test('clip: pictures in raw HTML (a table) are saved or left out, and none is fetched from this computer or its network', { skip: !ready && 'Chromium is not installed' }, async () => {
  const hits: string[] = []
  const server = createServer((req, res) => { hits.push(req.url ?? ''); res.end('x') })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as { port: number }).port
  try {
    const dir = mkdtempSync(join(tmpdir(), 'freehand-clip-test-'))
    const words = Array.from({ length: 400 }, (_, i) => `word${i}`).join(' ')
    writeFileSync(join(dir, 'page.html'), `<!doctype html><html><head><title>Table page</title></head><body><article><h1>Table page</h1><p>${words}</p>
      <table><thead><tr><th>Name</th><th>Picture</th></tr></thead><tbody>
      <tr><td>one</td><td colspan="1"><img src="http://127.0.0.1:${port}/a.png" alt="a"></td></tr>
      <tr><td>two</td><td><img src="http://127.0.0.1:${port}/b.png" srcset="http://127.0.0.1:${port}/b2.png 2x"><img src="file:///etc/hosts"></td></tr></tbody></table>
      <p>${words}</p></article></body></html>`)
    const r = spawnSync(process.execPath, [join(import.meta.dirname, 'clip.ts'), 'https://example.com/table', '--html', join(dir, 'page.html'), '--out', join(dir, 'out'), '--date', '2026-12-14'], { encoding: 'utf8', timeout: 120000 })
    assert.equal(r.status, 0, r.stderr)
    const { markdown } = JSON.parse(r.stdout.trim().split('\n').at(-1) as string) as { markdown: string }
    const written = readFileSync(markdown, 'utf8')
    assert.deepEqual(hits, [], 'nothing reached the server')
    assert.ok(!/127\.0\.0\.1|etc\/hosts|srcset/.test(written), written)
  } finally { server.close() }
})
