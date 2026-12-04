import { test } from 'node:test'
import assert from 'node:assert/strict'
import { changedText, handedOff, LATE_SYNC_MS, lookbackFrom, nextStep, wantedFile } from './watch.ts'

const NOW = Date.parse('2026-12-04T12:00:00Z')
const ago = (minutes: number): string => new Date(NOW - minutes * 60000).toISOString()
const QUIET = 3 * 60000

test('a first check starts watching from now, so an old backlog is not replayed', () => {
  const step = nextStep(null, [{ name: 'Old.note', modifiedTime: ago(600) }], NOW, QUIET)
  assert.deepEqual(step, { kind: 'start', lastSeen: new Date(NOW).toISOString(), seen: { 'Old.note': ago(600) } })
  if (step.kind === 'start') {
    assert.deepEqual(nextStep(step.lastSeen, [{ name: 'Old.note', modifiedTime: ago(600) }], NOW + 60000, QUIET, step.seen), { kind: 'none' }, 'and not later either')
  }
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
  assert.deepEqual(step, { kind: 'run', changed: [{ name: 'A.note', modifiedTime: ago(10) }, { name: 'B.pdf.mark', modifiedTime: ago(5) }], newest: ago(5),
    seen: { 'A.note': ago(10), 'B.pdf.mark': ago(5) } })
})

test('a notebook that syncs late, older than one already read, is still read once', () => {
  // B (edited 5 minutes ago) arrived first and was read; A, edited before it, lands only now.
  const seen = { 'B.note': ago(5) }
  const listed = [{ name: 'A.note', modifiedTime: ago(10) }, { name: 'B.note', modifiedTime: ago(5) }]
  const step = nextStep(ago(5), listed, NOW, QUIET, seen)
  assert.equal(step.kind, 'run')
  if (step.kind !== 'run') return
  assert.deepEqual(step.changed, [{ name: 'A.note', modifiedTime: ago(10) }])
  assert.equal(step.newest, ago(5), 'a late file never moves lastSeen back')
  assert.deepEqual(nextStep(step.newest, listed, NOW + 60000, QUIET, step.seen), { kind: 'none' }, 'and only once')
})

test('a late file with new pages is read again; one older than the lookback never is', () => {
  const seen = { 'A.note': ago(30) }
  const edited = nextStep(ago(5), [{ name: 'A.note', modifiedTime: ago(20) }], NOW, QUIET, seen)
  assert.equal(edited.kind, 'run', 'same name, another modified time')
  const ancient = new Date(Date.parse(ago(5)) - LATE_SYNC_MS - 60000).toISOString()
  assert.deepEqual(nextStep(ago(5), [{ name: 'Z.note', modifiedTime: ancient }], NOW, QUIET, {}), { kind: 'none' })
})

test('state saved before late syncs were tracked goes by lastSeen alone, then starts tracking', () => {
  const listed = [{ name: 'Old.note', modifiedTime: ago(61) }, { name: 'New.note', modifiedTime: ago(10) }]
  const step = nextStep(ago(60), listed, NOW, QUIET)
  assert.equal(step.kind, 'run')
  if (step.kind !== 'run') return
  assert.deepEqual(step.changed.map((c) => c.name), ['New.note'], 'no replay of what came before')
  assert.deepEqual(step.seen, { 'Old.note': ago(61), 'New.note': ago(10) })
})

test('a watcher lists from the lookback before lastSeen, or before now on its first check', () => {
  assert.equal(lookbackFrom(ago(0), NOW), new Date(NOW - LATE_SYNC_MS).toISOString())
  assert.equal(lookbackFrom(null, NOW + 1000), new Date(NOW + 1000 - LATE_SYNC_MS).toISOString())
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
