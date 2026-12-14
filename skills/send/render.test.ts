import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromiumReady } from '../../cli/chromium.ts'

const ready = await chromiumReady()

/** A server on this computer's own address that counts what asks it for anything. */
async function listen(): Promise<{ port: number; hits: string[]; close: () => void }> {
  const hits: string[] = []
  const server = createServer((req, res) => { hits.push(req.url ?? ''); res.end('x') })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return { port: (server.address() as { port: number }).port, hits, close: () => server.close() }
}

function render(dir: string, file: string): { status: number | null; stderr: string } {
  const r = spawnSync(process.execPath, [join(import.meta.dirname, 'render.ts'), file, '--mode', 'copy', '--title', 'T', '--source', 's', '--version', 'v', '--out', join(dir, 'out')], { encoding: 'utf8', timeout: 120000 })
  return { status: r.status, stderr: r.stderr }
}

test('render: a page never asks a server on this computer or its network for a picture', { skip: !ready && 'Chromium is not installed' }, async () => {
  const server = await listen()
  try {
    const dir = mkdtempSync(join(tmpdir(), 'freehand-render-test-'))
    writeFileSync(join(dir, 'a.md'), `# T\n\n![x](http://127.0.0.1:${server.port}/md.png)\n\n<img src="http://127.0.0.1:${server.port}/raw.png">\n`)
    const r = render(dir, join(dir, 'a.md'))
    assert.deepEqual(server.hits, [], 'nothing reached the server')
    assert.equal(r.status, 1, 'and the pictures that did not load are said')
    assert.match(r.stderr, /2 image\(s\) did not load/)
  } finally { server.close() }
})

test('render: a clipped page loads only the pictures clip saved beside it', { skip: !ready && 'Chromium is not installed' }, async () => {
  const server = await listen()
  try {
    const dir = mkdtempSync(join(tmpdir(), 'freehand-render-test-'))
    const other = join(dir, 'secret.png')
    writeFileSync(other, 'x')
    writeFileSync(join(dir, 'clip.md'), `---\ntitle: "T"\nclipped: 2026-12-14\n---\n\n# T\n\n<table><tr><td><img src="http://127.0.0.1:${server.port}/raw.png"></td><td><img src="file://${other}"></td></tr></table>\n`)
    const r = render(dir, join(dir, 'clip.md'))
    assert.deepEqual(server.hits, [])
    assert.equal(r.status, 0, r.stderr)
  } finally { server.close() }
})
