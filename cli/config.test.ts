import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { readConfig } from './config.ts'

/** A drive on disk with a notebooks folder, and a config file beside it. */
function setup(yml: (drive: string) => string): string {
  const top = mkdtempSync(join(tmpdir(), 'freehand-config-'))
  mkdirSync(join(top, 'drive', 'Supernote', 'Note', 'freehand test'), { recursive: true })
  const file = join(top, 'config.yml')
  writeFileSync(file, yml(join(top, 'drive')))
  return file
}

test('folders on the drive are written from its top; ~ is home; defaults fill the rest', () => {
  const file = setup((drive) => `drive: ${drive}\nnotebooks: [Supernote/Note/freehand test]\non:\n  pages: {then: echo hi}\n`)
  const c = readConfig(file)
  assert.equal(c.notebooks.length, 1)
  assert.ok(c.notebooks[0].endsWith(join('drive', 'Supernote', 'Note', 'freehand test')))
  assert.equal(c.pages.then, 'echo hi')
  assert.equal(c.pages.state, join(homedir(), '.freehand', 'pages'))
  assert.equal(c.state, join(homedir(), '.freehand', 'watch.json'))
  assert.deepEqual([c.quietMinutes, c.everySeconds, c.marks, c.repos, c.marksThen], [3, 30, [], [], null])
})

test('every problem is reported at once', () => {
  const file = setup(() => 'notebooks: [Supernote/Note]\nrepos: [/no/such/repo]\nquiet_minutes: soon\n')
  assert.throws(() => readConfig(file), (e: Error) => {
    for (const p of ['there\'s no drive:', 'repos need drive:', 'quiet_minutes should be a number', 'repos: no folder at /no/such/repo']) assert.ok(e.message.includes(p), p)
    return true
  })
})

test('a config with nothing to watch is refused, and a missing config says how to start', () => {
  assert.throws(() => readConfig(setup(() => 'every_seconds: 10\n')), /nothing to watch/)
  assert.throws(() => readConfig('/no/such/config.yml'), /no config at/)
})

test('config mode: launchd runs the same config, once a minute', async () => {
  const { fromConfig } = await import('./watch.ts')
  const file = setup((drive) => `drive: ${drive}\nnotebooks: [Supernote/Note/freehand test]\nstate: ${join(tmpdir(), `freehand-st-${process.pid}.json`)}\n`)
  const s = fromConfig(file, () => {})
  assert.deepEqual(s.program.slice(-3), ['--config', file, '--once'])
  assert.match(s.describe, /^notebooks in .*freehand test$/)
  await s.check() // first look: starts watching from now, runs nothing
  assert.ok((s.status?.() as { handled: { pages: { lastSeen: string } } }).handled.pages.lastSeen)
})
