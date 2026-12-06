import { test } from 'node:test'
import assert from 'node:assert/strict'
import { COMMANDS } from '../../cli/freehand.ts'
import { calls, codeIn, commandsIn, commandsPage, configPage, headerNotes, llmsTxt, schemaFile, skillsPage } from './reference.ts'
import { SKILLS } from '../../cli/skill-list.ts'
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

test('only shell blocks and inline code count as commands, and words inside code do not', () => {
  const md = 'Run `freehand marks scan --since 2026-12-01`, in `<the freehand folder>`.\n\n```sh\ncd x && freehand paper --place "$D" \\\n  --settings s.json | tee log\n```\n\n```text\n   freehand script (Apps Script)\n```\n'
  assert.equal(codeIn(md).length, 3)
  assert.deepEqual(calls(md), [{ command: 'paper', rest: ' --place "$D"    --settings s.json ' }, { command: 'marks', rest: ' scan --since 2026-12-01' }])
  assert.deepEqual(commandsIn(md), ['paper', 'marks scan'])
})

test('the skills page and llms.txt name every skill, with a way to get them', () => {
  for (const [name, dir] of Object.entries(SKILLS)) {
    assert.ok(skillsPage().includes(`[\`${name}\`](https://github.com/savdevarney/freehand/blob/main/skills/${dir}/SKILL.md)`), name)
    assert.ok(llmsTxt().includes(`[${name}](https://raw.githubusercontent.com/savdevarney/freehand/main/skills/${dir}/SKILL.md)`), name)
  }
  assert.ok(skillsPage().includes('| `marks scan`, `marks`, `marks close` |'), 'a skill is listed with the commands it runs')
  assert.match(llmsTxt(), /^# Freehand\n\n> /)
  for (const page of ['tutorials/first-proof/', 'tutorials/first-doc-loop/', 'how-to/step-up-to-the-cloud/']) assert.ok(llmsTxt().includes(`https://freehand.sh/docs/${page}`), page)
  assert.ok(llmsTxt().includes('freehand skills'))
})
