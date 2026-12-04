import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import { callerFor, paperTemplate, slugOf } from './add-repo.ts'
import { readPaper } from '../send/send-to-paper.ts'

test('a repo is named from its remote, ssh or https', () => {
  assert.equal(slugOf('git@github.com:org/site.git\n'), 'org/site')
  assert.equal(slugOf('https://github.com/org/katedevarney.art.git'), 'org/katedevarney.art')
  assert.equal(slugOf('https://github.com/org/notes'), 'org/notes')
  assert.throws(() => slugOf('https://gitlab.com/org/x'))
})

test('the caller gets the branch and time zone; the template is a valid, empty paper.yml', () => {
  const example = readFileSync(join(import.meta.dirname, '..', 'send', 'paper.example.yml'), 'utf8')
  const c = callerFor(example, { timeZone: 'America/Los_Angeles', branch: 'trunk' })
  const wf = parse(c)
  assert.deepEqual(wf.on.push.branches, ['trunk'])
  assert.equal(wf.jobs.send.with['time-zone'], 'America/Los_Angeles')
  assert.equal(wf.permissions.actions, 'read')
  const p = readPaper(paperTemplate('site'))
  assert.deepEqual([p.copies, p.proofs, p.edits, p.placedBy], [[], [], 'pull-request', 'workflow'])
})
