import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readConfig } from './config.ts'
import { configKeys, configSchema } from './config.schema.ts'

test('every key readConfig reads is in the schema, so the reference lists it', () => {
  const source = readFileSync(fileURLToPath(new URL('./config.ts', import.meta.url)), 'utf8')
  const read = new Set([...source.matchAll(/\braw\.(\w+)/g)].map((m) => m[1]))
  assert.deepEqual([...read].sort(), [...configKeys].sort())
  const on = new Set([...source.matchAll(/\bon\.(\w+)\?\.(\w+)/g)].map((m) => `${m[1]}.${m[2]}`))
  assert.deepEqual([...on].sort(), ['marks.then', 'pages.state', 'pages.then'])
  assert.deepEqual(Object.keys(configSchema.properties.on.properties.pages.properties).sort(), ['state', 'then'])
  assert.deepEqual(Object.keys(configSchema.properties.on.properties.marks.properties), ['then'])
})

test('the defaults in the schema are the ones readConfig applies', () => {
  const top = mkdtempSync(join(tmpdir(), 'freehand-schema-'))
  mkdirSync(join(top, 'notes'))
  const file = join(top, 'config.yml')
  writeFileSync(file, `repos: [${join(top, 'notes')}]\ndrive: ${top}\n`)
  const c = readConfig(file)
  const p = configSchema.properties
  assert.equal(c.quietMinutes, p.quiet_minutes.default)
  assert.equal(c.everySeconds, p.every_seconds.default)
  assert.equal(c.state, join(homedir(), p.state.default.slice(2)))
  assert.equal(c.pages.state, join(homedir(), p.on.properties.pages.properties.state.default.slice(2)))
})
