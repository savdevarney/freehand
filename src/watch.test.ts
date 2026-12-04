import { test } from 'node:test'
import assert from 'node:assert/strict'
import { changedText, handedOff, nextStep, wantedFile } from './watch.ts'

const NOW = Date.parse('2026-12-04T12:00:00Z')
const ago = (minutes: number): string => new Date(NOW - minutes * 60000).toISOString()
const QUIET = 3 * 60000

test('a first check starts watching from now, so an old backlog is not replayed', () => {
  assert.deepEqual(nextStep(null, [{ name: 'Old.note', modifiedTime: ago(600) }], NOW, QUIET), { kind: 'start', lastSeen: new Date(NOW).toISOString() })
})

test('only changes after the last one handled count', () => {
  assert.deepEqual(nextStep(ago(60), [{ name: 'Old.note', modifiedTime: ago(61) }, { name: 'Same.note', modifiedTime: ago(60) }], NOW, QUIET), { kind: 'none' })
})

test('a sync still uploading waits for the quiet period, from the newest change', () => {
  const step = nextStep(ago(60), [{ name: 'A.note', modifiedTime: ago(10) }, { name: 'B.note', modifiedTime: ago(1) }], NOW, QUIET)
  assert.equal(step.kind, 'wait')
  if (step.kind === 'wait') assert.equal(step.quietLeftMs, 2 * 60000)
})

test('quiet long enough: run, and remember the newest change', () => {
  const step = nextStep(ago(60), [{ name: 'A.note', modifiedTime: ago(10) }, { name: 'B.pdf.mark', modifiedTime: ago(5) }], NOW, QUIET)
  assert.deepEqual(step, { kind: 'run', changed: [{ name: 'A.note', modifiedTime: ago(10) }, { name: 'B.pdf.mark', modifiedTime: ago(5) }], newest: ago(5) })
})

test('notebooks and marks only; conflict copies and excluded names never', () => {
  assert.ok(wantedFile('Ideas.note', []))
  assert.ok(wantedFile('Book.PDF.mark', []))
  assert.ok(!wantedFile('Book.pdf', []))
  assert.ok(!wantedFile('Ideas_CONFLICT_2.note', []))
  assert.ok(!wantedFile('Private.note', ['private.note']))
})

test('the handoff holds while the computer wrote its file recently, and not after', () => {
  assert.ok(handedOff(JSON.stringify({ at: ago(3) }), NOW))
  assert.ok(!handedOff(JSON.stringify({ at: ago(11) }), NOW), 'stale')
  assert.ok(!handedOff(JSON.stringify({ at: new Date(NOW + 3600000).toISOString() }), NOW), 'a date far ahead is not trusted')
  assert.ok(!handedOff('not json', NOW))
  assert.ok(!handedOff(JSON.stringify({ at: 'soon' }), NOW))
  assert.ok(!handedOff(null, NOW))
})

test('the message names what changed', () => {
  assert.equal(changedText([{ name: 'A.note', modifiedTime: ago(1) }]), '1 file(s) changed on the e-ink device: A.note')
})
