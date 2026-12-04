import { test } from 'node:test'
import assert from 'node:assert/strict'
import { COMMANDS } from '../../cli/freehand.ts'
import { commandsPage, configPage, headerNotes, pythonNeeds, schemaFile } from './reference.ts'
import { configSchema } from '../../cli/config.schema.ts'

test('a TypeScript script\'s header comment loses its margin; a Python docstring is kept as written', () => {
  const ts = '#!/usr/bin/env node\n/**\n * freehand x: does a thing.\n *\n *   freehand x <file>   usage\n */\nimport a from "a"\n'
  assert.equal(headerNotes(ts), 'freehand x: does a thing.\n\n  freehand x <file>   usage')
  const py = '#!/usr/bin/env python3\n"""Read things.\n\n    python3 x.py <file>\n"""\nimport sys\n'
  assert.equal(headerNotes(py), 'Read things.\n\n    python3 x.py <file>')
})

test('the packages a Python script asks uv for are read from its script block', () => {
  const py = '# /// script\n# requires-python = ">=3.10"\n# dependencies = ["supernotelib==0.7.3", "pillow>=10"]\n# ///\n"""doc"""\n'
  assert.deepEqual(pythonNeeds(py), ['supernotelib==0.7.3', 'pillow>=10'])
  assert.deepEqual(pythonNeeds('console.log(1)'), [])
})

test('the commands page has a section for every command, with the notes its script gives', () => {
  const page = commandsPage()
  for (const name of Object.keys(COMMANDS)) assert.ok(page.includes(`\n## ${name}\n`), name)
  assert.ok(page.includes('supernotelib'), 'the Python commands list their packages')
  assert.ok(!page.includes('\n\n\n'), 'no runs of blank lines')
})

test('the config page has a row for every key in the schema, and the schema file is the schema', () => {
  const page = configPage()
  for (const key of ['drive', 'notebooks', 'on.pages.then', 'on.marks.then', 'quiet_minutes', 'state']) assert.ok(page.includes(`| \`${key}\` |`), key)
  assert.deepEqual(JSON.parse(schemaFile()), JSON.parse(JSON.stringify(configSchema)))
})
