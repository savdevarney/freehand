import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { Console, Effect } from 'effect'
import * as NodeContext from '@effect/platform-node/NodeContext'
import { readConfig } from './config.ts'

const go = <A, E>(e: Effect.Effect<A, E, NodeContext.NodeContext>): Promise<A> => Effect.runPromise(e.pipe(Effect.provide(NodeContext.layer)))
const quiet = { ...Effect.runSync(Console.consoleWith(Effect.succeed)), log: () => Effect.void }

/** A drive on disk with a notebooks folder, and a config file beside it. */
function setup(yml: (drive: string) => string): string {
  const top = mkdtempSync(join(tmpdir(), 'freehand-config-'))
  mkdirSync(join(top, 'drive', 'Supernote', 'Note', 'freehand test'), { recursive: true })
  const file = join(top, 'config.yml')
  writeFileSync(file, yml(join(top, 'drive')))
  return file
}

test('folders on the drive are written from its top; ~ is home; defaults fill the rest', async () => {
  const file = setup((drive) => `drive: ${drive}\nnotebooks: [Supernote/Note/freehand test]\non:\n  pages: {then: echo hi}\n`)
  const c = await go(readConfig(file))
  assert.equal(c.notebooks.length, 1)
  assert.ok(c.notebooks[0].endsWith(join('drive', 'Supernote', 'Note', 'freehand test')))
  assert.equal(c.pages.then, 'echo hi')
  assert.equal(c.pages.state, join(homedir(), '.freehand', 'pages'))
  assert.equal(c.state, join(homedir(), '.freehand', 'watch.json'))
  assert.deepEqual([c.quietMinutes, c.everySeconds, c.marks, c.repos, c.marksThen], [3, 30, [], [], null])
})

test('every problem is reported at once', async () => {
  const file = setup(() => 'notebooks: [Supernote/Note]\nrepos: [/no/such/repo]\nquiet_minutes: soon\n')
  const e = await go(Effect.flip(readConfig(file)))
  assert.equal(e._tag, 'ConfigError')
  for (const p of ['there\'s no drive:', 'repos need drive:', 'quiet_minutes should be a number', 'repos: no folder at /no/such/repo']) assert.ok(e.message.includes(p), p)
})

test('wrong kinds of value are named by setting, once each, in plain words', async () => {
  const file = setup((drive) => `drive: ${drive}\nnotebooks: [Supernote/Note/freehand test, 4, 5]\nmarks: nope\nalive: 7\nevery_seconds: -1\non:\n  pages: {then: 3}\n`)
  const e = await go(Effect.flip(readConfig(file)))
  assert.deepEqual(e.problems, [
    'notebooks should be a list of paths', 'marks should be a list of paths', 'alive should be text',
    'on.pages.then should be text', 'every_seconds should be a number above 0', 'nothing to watch: give notebooks, marks or repos',
  ])
})

test('a config with nothing to watch is refused, and a missing config says how to start', async () => {
  assert.match((await go(Effect.flip(readConfig(setup(() => 'every_seconds: 10\n'))))).message, /nothing to watch/)
  assert.match((await go(Effect.flip(readConfig('/no/such/config.yml')))).message, /no config at/)
})

test('config mode: launchd runs the same config, once a minute', async () => {
  const { fromConfig } = await import('./watch.ts')
  const file = setup((drive) => `drive: ${drive}\nnotebooks: [Supernote/Note/freehand test]\nstate: ${join(tmpdir(), `freehand-st-${process.pid}.json`)}\n`)
  const s = await go(fromConfig(file))
  assert.deepEqual(s.program.slice(-3), ['--config', file, '--once'])
  assert.match(s.describe, /^notebooks in .*freehand test$/)
  await go(s.check.pipe(Effect.withConsole(quiet))) // first look: starts watching from now, runs nothing
  assert.ok(((await go(s.status!)) as { handled: { pages: { lastSeen: string } } }).handled.pages.lastSeen)
})
