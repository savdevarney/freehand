import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dequeue, emptyManifest, globRegex, leftTo, placeFor, placeHere, placeHereOnTablet, plan, readPaper, record, render, setupRenderers, summary, titleOf, wholeFolder, workflowFor, type Manifest, type Plan, type Renderer } from './send-to-paper.ts'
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

test('only files the repo really holds are sent: no path out of it, and no link to somewhere else', () => {
  const secret = join(mkdtempSync(join(tmpdir(), 'paper-elsewhere-')), 'private.md')
  writeFileSync(secret, '# Private\n\nnot the repo\'s to send\n')
  const dir = repo({ 'paper.yml': 'copies:\n  - docs/*.md\n', 'docs/a.md': '# A\n' })
  symlinkSync(secret, join(dir, 'docs/linked.md'))
  symlinkSync(join(dir, 'docs/a.md'), join(dir, 'docs/also-a.md')) // a link inside the repo is the repo's own
  const due = plan(dir, emptyManifest(), 'notes', RENDERER).due.map((d) => d.path).sort()
  assert.deepEqual(due, ['docs/a.md', 'docs/also-a.md'])

  for (const file of ['docs/linked.md', `../${secret.split('/').slice(-2).join('/')}`]) {
    writeFileSync(join(dir, 'paper.yml'), `proofs:\n  - ${file}\n`)
    assert.throws(() => plan(dir, emptyManifest(), 'notes', RENDERER), /is not a file in this repo/, file)
  }
})

test("the page: the repo's, an entry's, and the person's usual one, in that order; a change sends the copy again", () => {
  const files = { 'docs/a.md': '# A\n', 'docs/quiz/q.md': '# Q\n', 'docs/plan.md': '# Plan\n' }
  const dir = repo({ ...files, 'paper.yml': 'copies:\n  - {glob: docs/quiz/*.md, page: worksheet}\n  - docs/a.md\nproofs:\n  - {file: docs/plan.md, page: edit}\n' })
  const plain = plan(dir, emptyManifest(), 'notes', RENDERER)
  assert.deepEqual(plain.due.map((d) => [d.path, d.page]), [['docs/a.md', undefined], ['docs/quiz/q.md', 'worksheet'], ['docs/plan.md', 'edit']])

  writeFileSync(join(dir, 'paper.yml'), 'page: article\npresets: {quiz: worksheet large}\ncopies:\n  - {glob: docs/quiz/*.md, page: quiz}\n  - docs/a.md\n')
  const mine = { page: 'left', presets: { recipe: 'article huge' } }
  const p = plan(dir, emptyManifest(), 'notes', RENDERER, mine)
  assert.deepEqual(p.due.map((d) => [d.path, d.page]), [['docs/a.md', 'left article'], ['docs/quiz/q.md', 'left article quiz']])
  assert.deepEqual(p.due[0].presets, { recipe: 'article huge', quiz: 'worksheet large' })
  assert.notEqual(p.due[0].fingerprint, plain.due[0].fingerprint, 'the page is part of what a copy is built from')

  writeFileSync(join(dir, 'paper.yml'), 'page: sudy\ncopies: [docs/a.md]\n')
  assert.throws(() => plan(dir, emptyManifest(), 'notes', RENDERER), /paper\.yml: page: no "sudy"/)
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

test("a repo's own renderer: it makes the PDF and may name the copy; Freehand records it, and a change to the renderer sends again", () => {
  const dir = repo({
    'paper.yml': `copies: [notes/*.md]
renderers:
  copy:
    setup: echo ready > tools/ready
    run: node tools/render.mjs
    files: [tools/render.mjs]
`,
    'notes/01-a.md': '---\nstudy_copy: "study/old name.pdf"\n---\n# A\n\n![x](x.png)\n',
    // Prints where its copy goes, as a repo that names its own copies would.
    'tools/render.mjs': `import { writeFileSync } from 'node:fs'
const a = process.argv.slice(2), out = a[a.indexOf('--out') + 1]
writeFileSync(out + '/x.pdf', '%PDF ' + a[a.indexOf('--title') + 1])
console.log('working...')
console.log(JSON.stringify({ pdf: out + '/x.pdf', pages: 4, to: 'study/old name.pdf' }))
`,
  })
  const p = plan(dir, emptyManifest(), 'notes', RENDERER)
  assert.equal(p.due.length, 1)
  setupRenderers(p, dir, () => {})
  assert.equal(readFileSync(join(dir, 'tools/ready'), 'utf8'), 'ready\n')
  const out = mkdtempSync(join(tmpdir(), 'paper-out-'))
  const r = render(p, { repo: dir, out, prefix: 'paper-x', repoSlug: 'me/notes', commit: 'abc1234', date: '2026-12-03', log: () => {} })
  assert.deepEqual(r.failed, [])
  const e = JSON.parse(readFileSync(join(out, '1', 'paper-batch.json'), 'utf8')).entries[0]
  assert.deepEqual([e.name, e.under, e.folder.setting, e.path], ['old name.pdf', ['study'], 'documents', 'Supernote/Document/study/old name.pdf'])
  const rec = JSON.parse(readFileSync(join(out, '1', '001.json'), 'utf8'))
  assert.deepEqual([rec.pdf, rec.pages, rec.made_by, rec.source.path], ['old name.pdf', 4, 'repo-renderer', 'notes/01-a.md'])
  assert.match(readFileSync(join(out, '1', '001.md'), 'utf8'), /\{\{image:1\}\}/)
  record(dir, 'freehand/paper.json', p.manifest, r.sent)
  const m = JSON.parse(readFileSync(join(dir, 'freehand/paper.json'), 'utf8'))
  assert.equal(m.copies['notes/01-a.md'].pdf, 'old name.pdf')
  assert.deepEqual(plan(dir, m, 'notes', RENDERER).due, [], 'named by the renderer, so the title is not compared')
  writeFileSync(join(dir, 'tools/render.mjs'), readFileSync(join(dir, 'tools/render.mjs'), 'utf8') + '// changed\n')
  assert.equal(plan(dir, m, 'notes', RENDERER).due.length, 1, 'the renderer changed')
})

test('the plan says what is due and who has it, and never that something was sent', () => {
  const due = [{ mode: 'copy', path: 'a.md', place: { path: 'study/A.pdf' } }, { mode: 'proof', path: 'b.md', place: { path: 'proofs/B - proof 1.pdf' } }] as unknown as Plan['due']
  assert.equal(summary({ due }, { planning: true }), 'Due: 1 copy and 1 proof.\n- copy: a.md → study/A.pdf\n- proof: b.md → proofs/B - proof 1.pdf')
  assert.match(summary({ due }, { planning: true, leftTo: 'GitHub sends it.' }), /^Due: 1 copy and 1 proof\. Not sent from here: GitHub sends it\.\n/)
  assert.match(summary({ due }, { planning: false, leftTo: 'GitHub sends it.' }), /^Nothing sent from here: GitHub sends it\. Due: 1 copy and 1 proof\.\n/)
  assert.match(summary({ due }, { planning: false }), /^Sending 1 copy and 1 proof to paper\.\n/)
  assert.equal(summary({ due: [] }, { planning: false }), 'Nothing is due: every copy is current, and no proof is waiting.')
})

test('paper.yml is checked as it is read: a typo is said, not sent around', () => {
  assert.throws(() => readPaper('edits: mian\n'), /edits should be pull-request or main, not "mian"/)
  assert.throws(() => readPaper('copies: docs\/*.md\n'), /copies should be a list/)
  assert.throws(() => readPaper('copies:\n  - folder: study\n'), /copies\[0\] needs a glob/)
  assert.throws(() => readPaper('proofs:\n  - title: A plan\n'), /proofs\[0\] needs a file/)
  assert.throws(() => readPaper('presets:\n  quiz: 5\n'), /presets\.quiz should be text/)
  assert.throws(() => readPaper('placedby: local\n'), /there is no placedby: key/)
  assert.throws(() => readPaper('renderers:\n  copy:\n    setup: npm ci\n'), /renderers\.copy needs run:/)
  assert.throws(() => readPaper('renderers:\n  draft:\n    run: x\n'), /a renderer is for copy or proof/)
  assert.throws(() => readPaper('copies: ["notes/[draft.md"]\n'), /has a \[ with no \] to close it/)
  assert.throws(() => readPaper('- a\n- b\n'), /should be a set of keys/)
  assert.throws(() => readPaper('copies: [\n'), /isn't valid YAML/)
  // Every problem at once, so it is fixed in one go.
  assert.throws(() => readPaper('presets:\n  quiz: 5\nedits: mian\n'), (e: Error) => e.message.split('\n').length === 3)
  // What the docs show still reads, the key only an agent uses included.
  const p = readPaper('placed_by: local\nfollow: [docs/plan.md]\ncopies:\n  - docs/**/*.md\n  - {glob: "notes/*.md", folder: study/notes, page: article}\nproofs:\n  - {file: docs/plan.md, title: The plan}\npresets: {quiz: worksheet large}\n')
  assert.deepEqual([p.placedBy, p.copies.length, p.copies[1]?.folder, p.proofs[0]?.title, p.presets.quiz], ['local', 2, 'study/notes', 'The plan', 'worksheet large'])
})

test('a folder named under copies means every markdown file in it', () => {
  assert.equal(wholeFolder('docs/'), 'docs/**/*.md')
  assert.equal(wholeFolder('docs'), 'docs/**/*.md')
  assert.equal(wholeFolder('./'), '**/*.md')
  assert.equal(wholeFolder('docs/*.md'), 'docs/*.md')
  assert.equal(wholeFolder('docs/a.md'), 'docs/a.md')
  const p = readPaper('copies:\n  - docs/\n  - {glob: notes, folder: study/notes}\n')
  assert.deepEqual(p.copies.map((c) => c.glob), ['docs/**/*.md', 'notes/**/*.md'])
  const re = globRegex(p.copies[0]!.glob)
  assert.ok(re.test('docs/a.md') && re.test('docs/deep/er/b.md'))
  assert.ok(!re.test('docsy/a.md') && !re.test('docs/a.txt') && !re.test('a.md'))
})

test('a glob with an unclosed [ is refused, not looped on', () => {
  assert.throws(() => globRegex('notes/[draft.md'), /no \] to close it/)
  assert.ok(globRegex('notes/[ab].md').test('notes/a.md'))
})

test("the watcher's send refuses a repo's own renderer unless the config allows that repo", () => {
  const dir = repo({ 'paper.yml': 'placed_by: local\ncopies: ["*.md"]\nrenderers:\n  copy:\n    run: touch ran-the-renderer; false\n', 'a.md': '# A\n' })
  const git = (...a: string[]): void => { execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir }) }
  git('init', '-q'); git('add', '.'); git('commit', '-qm', 'one')
  const top = mkdtempSync(join(tmpdir(), 'paper-drive-'))
  for (const f of ['Supernote/Document/proofs', 'Supernote/Document/study', 'freehand/sent']) mkdirSync(join(top, f), { recursive: true })
  writeFileSync(join(top, 'freehand/settings.json'), JSON.stringify({ freehand: 1, tablet: 'supernote', documents: { folder: 'Supernote/Document' },
    proofs: { folder: 'Supernote/Document/proofs' }, copies: { folder: 'Supernote/Document/study' }, sent: { folder: 'freehand/sent' } }))
  const r = spawnSync(process.execPath, [join(import.meta.dirname, 'send-to-paper.ts'), '--place', top, '--no-own-renderers'], { cwd: dir, encoding: 'utf8' })
  assert.equal(r.status, 1, r.stderr)
  assert.match(r.stderr, /has a renderer of its own, which runs the repo's code.*run_renderers:/s)
  assert.ok(!existsSync(join(dir, 'ran-the-renderer')), 'the renderer was not run')
})

test('the workflow that sends a repo is found by what it calls, wherever it is named', () => {
  const dir = repo({ 'paper.yml': 'copies: []\n' })
  assert.equal(workflowFor(dir), null, 'no workflows folder')
  mkdirSync(join(dir, '.github/workflows'), { recursive: true })
  writeFileSync(join(dir, '.github/workflows/check.yml'), 'jobs:\n  check:\n    uses: someone/else/.github/workflows/check.yml@v1\n')
  writeFileSync(join(dir, '.github/workflows/paper.yml'), 'jobs:\n  send:\n    # uses: savdevarney/freehand/.github/workflows/send-to-paper.yml@v0.7.0\n')
  assert.equal(workflowFor(dir), null, 'a line that is commented out sends nothing')
  writeFileSync(join(dir, '.github/workflows/paper.yml'), 'jobs:\n  send:\n    uses: savdevarney/freehand/.github/workflows/send-to-paper.yml@v0.7.0\n')
  assert.equal(workflowFor(dir), '.github/workflows/paper.yml')
  writeFileSync(join(dir, '.github/workflows/paper.yml'), 'jobs:\n  send:\n    uses: ./.github/workflows/send-to-paper.yml  # a fork calls its own\n')
  assert.equal(workflowFor(dir), '.github/workflows/paper.yml')
})

test('each sender is chosen where it is set up, and only the watcher steps aside for the workflow', () => {
  const none = { placedBy: null }
  const workflow = '.github/workflows/send-to-paper.yml'
  assert.equal(leftTo(none, { here: false, unlessWorkflow: false, workflow }), null, 'the workflow sends the repo that has it')
  assert.equal(leftTo(none, { here: true, unlessWorkflow: false, workflow }), null, 'a typed freehand send always sends')
  assert.equal(leftTo(none, { here: true, unlessWorkflow: true, workflow: null }), null, 'the watcher sends a repo with no workflow, and no key to say so')
  assert.match(leftTo(none, { here: true, unlessWorkflow: true, workflow }) ?? '', /has the Send to paper workflow \(\.github\/workflows\/send-to-paper\.yml\), so GitHub sends it/)
  assert.equal(leftTo({ placedBy: 'workflow' }, { here: true, unlessWorkflow: false, workflow }), null, 'placed_by: workflow no longer turns a typed send away')
  // An older paper.yml: placed_by: local still keeps the workflow off, and the watcher on.
  assert.match(leftTo({ placedBy: 'local' }, { here: false, unlessWorkflow: false, workflow }) ?? '', /placed_by: local, which leaves this repo to a computer.*going away/)
  assert.equal(leftTo({ placedBy: 'local' }, { here: true, unlessWorkflow: true, workflow }), null)
  // The key was never checked before, so a repo may have a word of its own there. It reads as it always did.
  assert.equal(readPaper('placed_by: mac\n').placedBy, 'mac')
  assert.match(leftTo({ placedBy: 'mac' }, { here: false, unlessWorkflow: false, workflow }) ?? '', /placed_by: mac, which leaves this repo to a computer/)
  assert.equal(leftTo({ placedBy: 'mac' }, { here: true, unlessWorkflow: true, workflow }), null)
})

test('a sender that lost its note of what it sent sends nothing twice, and a repeated proof keeps its place in the queue', () => {
  const dir = repo({ 'paper.yml': 'copies: [a.md]\nproofs:\n  - plan.md\n', 'a.md': '# A\n', 'plan.md': '# Plan\n' })
  const top = mkdtempSync(join(tmpdir(), 'paper-drive-'))
  for (const f of ['Supernote/Document/proofs', 'Supernote/Document/study', 'freehand/sent']) mkdirSync(join(top, f), { recursive: true })
  writeFileSync(join(top, 'freehand/settings.json'), JSON.stringify({ freehand: 1, tablet: 'supernote', documents: { folder: 'Supernote/Document' },
    proofs: { folder: 'Supernote/Document/proofs' }, copies: { folder: 'Supernote/Document/study' }, sent: { folder: 'freehand/sent' } }))
  const said: string[] = []
  const send = (manifest: Manifest): void => placeHere(plan(dir, manifest, 'notes', RENDERER), { repo: dir, repoSlug: 'me/notes', commit: 'abc1234def', manifestPath: 'freehand/paper.json', drive: top, renderer: fake, log: (s) => { said.push(s) } })
  const pdfs = (): string[] => [...readdirSync(join(top, 'Supernote/Document/proofs')), ...readdirSync(join(top, 'Supernote/Document/study'))].sort()

  send(emptyManifest())
  assert.deepEqual(pdfs(), ['A.pdf', 'notes Plan - proof 1.pdf'])
  assert.match(readFileSync(join(dir, 'paper.yml'), 'utf8'), /proofs: \[\]/, 'the round went out, so its line came off')
  const records = readdirSync(join(top, 'freehand/sent')).length

  // Another checkout of the repo, or this one with the note thrown away: the line is back, and
  // all it knows is the round numbers it can count in the sent folder.
  writeFileSync(join(dir, 'paper.yml'), 'copies: [a.md]\nproofs:\n  - plan.md\n')
  writeFileSync(join(top, 'Supernote/Document/study/A.pdf.mark'), 'ink')
  said.length = 0
  send({ ...emptyManifest(), rounds: { 'copy:A': 1, 'proof:notes Plan': 1 } })
  assert.deepEqual(pdfs(), ['A.pdf', 'A.pdf.mark', 'notes Plan - proof 1.pdf'], 'no second round, and the marked copy was not rewritten')
  assert.equal(readdirSync(join(top, 'freehand/sent')).length, records, 'no record was filed for what was not sent')
  assert.ok(said.includes('already current: copies/A.pdf'), said.join('\n'))
  assert.ok(said.some((s) => /^plan\.md is still under proofs: in paper\.yml/.test(s)), said.join('\n'))
  assert.match(readFileSync(join(dir, 'paper.yml'), 'utf8'), /- plan\.md/, 'the line stays for a pull, or the person, to take off')
  const m = JSON.parse(readFileSync(join(dir, 'freehand/paper.json'), 'utf8')) as Manifest
  assert.equal(m.rounds['proof:notes Plan'], 1, 'the round that was not sent is not counted')
  assert.equal(m.copies['a.md']?.round, 1)
  assert.deepEqual(plan(dir, m, 'notes', RENDERER).due.map((d) => d.mode), ['proof'], 'and the copy is noted as current again')
})

test("a repo's proof goes to a reMarkable through the cable, and is noted as sent only once the tablet has it", async () => {
  const dir = repo({ 'paper.yml': 'copies: []\nproofs:\n  - plan.md\n', 'plan.md': '# Plan\n' })
  const top = mkdtempSync(join(tmpdir(), 'paper-records-'))
  mkdirSync(join(top, 'freehand'), { recursive: true })
  writeFileSync(join(top, 'freehand/settings.json'), JSON.stringify({ freehand: 1, tablet: 'remarkable', documents: { folder: 'Freehand' },
    proofs: { folder: 'Freehand/proofs' }, copies: { folder: 'Freehand/study' }, sent: { folder: 'freehand/sent' }, remarkable: { send: 'usb' } }))
  const uploads: string[] = []
  let down = true
  const tablet: typeof fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    if (down) throw new Error('connect ECONNREFUSED')
    const url = new URL(String(input))
    if (init.method === 'POST' && url.pathname === '/upload') { uploads.push(((init.body as FormData).get('file') as File).name); return new Response('ok') }
    return Response.json([])
  }) as typeof fetch
  const o = { repo: dir, repoSlug: 'me/notes', commit: 'abc1234def', manifestPath: 'freehand/paper.json', drive: top, renderer: fake, log: () => {}, tablet: { home: mkdtempSync(join(tmpdir(), 'paper-home-')), fetch: tablet } }

  await assert.rejects(placeHereOnTablet(plan(dir, emptyManifest(), 'notes', RENDERER), o), /could not reach the reMarkable over USB/)
  assert.match(readFileSync(join(dir, 'paper.yml'), 'utf8'), /- plan\.md/, 'nothing was sent, so the line stays')
  assert.ok(!existsSync(join(top, 'freehand/sent')) || readdirSync(join(top, 'freehand/sent')).length === 0)

  down = false
  await placeHereOnTablet(plan(dir, emptyManifest(), 'notes', RENDERER), o)
  assert.deepEqual(uploads, ['notes Plan - proof 1.pdf'])
  assert.match(readFileSync(join(dir, 'paper.yml'), 'utf8'), /proofs: \[\]/, 'sent, so its line came off')
  assert.equal(readdirSync(join(top, 'freehand/sent')).length, 2, 'a record and its snapshot')
})
