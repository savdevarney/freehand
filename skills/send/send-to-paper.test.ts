import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dequeue, emptyManifest, placeFor, plan, readPaper, record, render, titleOf, type Renderer } from './send-to-paper.ts'
import { buildRecord, pdfName } from '../../src/core.ts'

function repo(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'paper-repo-'))
  for (const [p, text] of Object.entries(files)) {
    mkdirSync(join(dir, p, '..'), { recursive: true })
    writeFileSync(join(dir, p), text)
  }
  return dir
}

// Stands in for render.ts: writes a tiny PDF, the record and the snapshot, as render.ts names them.
const fake: Renderer = (d, o) => {
  const work = mkdtempSync(join(tmpdir(), 'paper-built-'))
  const parsed = buildRecord({ title: d.title, mode: d.mode, round: d.round, date: o.date, sentAt: 'now', version: `commit ${o.commit.slice(0, 7)}`,
    source: { label: d.path, kind: 'git', repo: o.repoSlug, path: d.path, commit: o.commit }, pages: 3, images: [], sha256: null, madeBy: 'freehand-render' })
  writeFileSync(join(work, parsed.pdf), '%PDF fake')
  writeFileSync(join(work, `${parsed.name}.json`), JSON.stringify(parsed))
  writeFileSync(join(work, parsed.snapshot), 'words\n')
  return { pdf: join(work, parsed.pdf), record: join(work, `${parsed.name}.json`), snapshot: join(work, parsed.snapshot), parsed, work }
}
const RENDERER = [join(import.meta.dirname, 'render.ts')]

const PAPER = `# what goes to paper
copies:
  - docs/dives/*.md
  - {glob: docs/papers/*.md, folder: study/papers}
proofs:
  - docs/plan.md # the launch plan
  - {file: docs/other.md, title: "other one"}
edits: main
`

test('titles come from the frontmatter, the first heading or the name, before any colon', () => {
  assert.equal(titleOf('---\ntitle: "Queues: a primer"\n---\n# x\n', 'a.md'), 'Queues')
  assert.equal(titleOf('intro\n# The plan\n', 'docs/plan.md'), 'The plan')
  assert.equal(titleOf('no heading', 'docs/my-file.md'), 'my-file')
})

test('without Drive IDs, places name the settings folder; with them, the nearest known folder', () => {
  const none = readPaper('').drive
  assert.deepEqual(placeFor('proof', null, 'p - proof 1.pdf', none).folder, { path: 'proofs', id: '', setting: 'proofs' })
  assert.deepEqual(placeFor('copy', null, 'a.pdf', none).folder, { path: 'copies', id: '', setting: 'copies' })
  const p = placeFor('copy', 'study/papers', 'a.pdf', none)
  assert.deepEqual([p.folder.setting, p.under, p.path], ['documents', ['study', 'papers'], 'Supernote/Document/study/papers/a.pdf'])
  const known = readPaper(`drive:
  root: {path: Supernote/Document, id: ROOT}
  folders: [{path: Supernote/Document/study, id: STUDY}]
`).drive
  const k = placeFor('copy', 'Supernote/Document/study/papers'.slice('Supernote/Document/'.length), 'a.pdf', known)
  assert.deepEqual([k.folder.id, k.under], ['STUDY', ['papers']])
  assert.throws(() => placeFor('copy', 'study/../x', 'a.pdf', none), /not a folder path/)
})

test('the plan: changed copies and queued proofs, each with its next round', () => {
  const dir = repo({ 'paper.yml': PAPER, 'docs/dives/01-queues.md': '# Queues\n', 'docs/papers/p.md': '# A paper\n', 'docs/plan.md': '# Launch\n', 'docs/other.md': 'x', 'README.md': '# no' })
  const m = emptyManifest()
  m.rounds['proof:notes Launch'] = 2
  const p = plan(dir, m, 'notes', RENDERER)
  assert.deepEqual(p.due.map((d) => [d.mode, d.path, d.title, d.round]), [
    ['copy', 'docs/dives/01-queues.md', 'Queues', 1],
    ['copy', 'docs/papers/p.md', 'A paper', 1],
    ['proof', 'docs/plan.md', 'notes Launch', 3],
    ['proof', 'docs/other.md', 'other one', 1],
  ])
  assert.equal(p.due[1].place.path, 'Supernote/Document/study/papers/A paper.pdf')
  assert.equal(p.due[2].place.name, 'notes Launch - proof 3.pdf')
})

test('render and record: batches for the script, the manifest, and the queue emptied; nothing twice', () => {
  const dir = repo({ 'paper.yml': PAPER, 'docs/dives/01-queues.md': '# Queues\n', 'docs/papers/p.md': '# A paper\n', 'docs/plan.md': '# Launch\n', 'docs/other.md': 'x' })
  const out = mkdtempSync(join(tmpdir(), 'paper-out-'))
  const p = plan(dir, emptyManifest(), 'notes', RENDERER)
  const r = render(p, { repo: dir, out, prefix: 'paper-abc1234', repoSlug: 'me/notes', commit: 'abc1234def', date: '2026-12-03', renderer: fake, log: () => {} })
  assert.deepEqual([r.batches, r.failed, r.deferred, r.sent.length], [1, [], 0, 4])
  const batch = JSON.parse(readFileSync(join(out, '1', 'paper-batch.json'), 'utf8'))
  assert.equal(batch.artifact, 'paper-abc1234-1')
  assert.deepEqual(batch.entries.map((e: { file: string; record: string; snapshot: string }) => [e.file, e.record, e.snapshot])[3], ['004.pdf', '004.json', '004.md'])
  assert.equal(batch.entries[2].record_name, 'notes Launch (proof 1, 2026-12-03)')
  assert.equal(batch.entries[2].name, pdfName('notes Launch', 'proof', 1))
  assert.equal(readFileSync(join(out, '1', '003.md'), 'utf8'), 'words\n')

  record(dir, 'freehand/paper.json', p.manifest, r.sent)
  const manifest = JSON.parse(readFileSync(join(dir, 'freehand/paper.json'), 'utf8'))
  assert.equal(manifest.rounds['proof:notes Launch'], 1)
  assert.equal(manifest.copies['docs/dives/01-queues.md'].artifact, 'paper-abc1234-1')
  const yml = readFileSync(join(dir, 'paper.yml'), 'utf8')
  assert.match(yml, /^proofs: \[\]$/m, 'both proofs taken off the queue')
  assert.match(yml, /# what goes to paper/, 'comments kept')

  const again = plan(dir, manifest, 'notes', RENDERER)
  assert.deepEqual(again.due, [], 'copies unchanged since they were sent, and no proofs queued')
  writeFileSync(join(dir, 'docs/dives/01-queues.md'), '# Queues\nmore\n')
  assert.deepEqual(plan(dir, manifest, 'notes', RENDERER).due.map((d) => [d.path, d.round]), [['docs/dives/01-queues.md', 2]])
})

test('a file that will not render is reported, and the rest still go', () => {
  const dir = repo({ 'paper.yml': 'proofs: [a.md, b.md]\n', 'a.md': '# A', 'b.md': '# B' })
  const p = plan(dir, emptyManifest(), 'notes', RENDERER)
  const broken: Renderer = (d, o) => { if (d.path === 'a.md') throw new Error('1 image(s) did not load'); return fake(d, o) }
  const r = render(p, { repo: dir, out: mkdtempSync(join(tmpdir(), 'paper-out-')), prefix: 'paper-x', repoSlug: 'me/notes', commit: 'abc1234', date: '2026-12-03', renderer: broken, log: () => {} })
  assert.deepEqual(r.failed, ['proof a.md: 1 image(s) did not load'])
  record(dir, 'freehand/paper.json', p.manifest, r.sent)
  assert.match(readFileSync(join(dir, 'paper.yml'), 'utf8'), /a\.md/, 'the failed proof stays queued')
  assert.doesNotMatch(readFileSync(join(dir, 'paper.yml'), 'utf8'), /b\.md/)
})

test('dequeue keeps comments and turns an empty queue into []', () => {
  assert.equal(dequeue('# keep\nproofs:\n  - a.md\n  - b.md # two\n', [0]), '# keep\nproofs:\n  - b.md # two\n')
  assert.equal(dequeue('proofs:\n  - a.md\n', [0]), 'proofs: []\n')
})
