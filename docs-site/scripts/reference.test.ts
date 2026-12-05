import { test } from 'node:test'
import assert from 'node:assert/strict'
import { COMMANDS } from '../../cli/freehand.ts'
import { commandsPage, configPage, headerNotes, schemaFile } from './reference.ts'
import { configSchema } from '../../cli/config.schema.ts'

test('a script\'s header comment loses its margin', () => {
  const ts = '#!/usr/bin/env node\n/**\n * freehand x: does a thing.\n *\n *   freehand x <file>   usage\n */\nimport a from "a"\n'
  assert.equal(headerNotes(ts), 'freehand x: does a thing.\n\n  freehand x <file>   usage')
  assert.equal(headerNotes('console.log(1)'), '')
})

test('the commands page has a section for every command, with the notes its script gives', () => {
  const page = commandsPage()
  for (const name of Object.keys(COMMANDS)) assert.ok(page.includes(`\n## ${name}\n`), name)
  assert.ok(!/python|\buv\b/i.test(page), 'no command needs anything but Node')
  assert.ok(!page.includes('\n\n\n'), 'no runs of blank lines')
})

test('the config page has a row for every key in the schema, and the schema file is the schema', () => {
  const page = configPage()
  for (const key of ['drive', 'notebooks', 'on.pages.then', 'on.marks.then', 'quiet_minutes', 'state']) assert.ok(page.includes(`| \`${key}\` |`), key)
  assert.deepEqual(JSON.parse(schemaFile()), JSON.parse(JSON.stringify(configSchema)))
})
