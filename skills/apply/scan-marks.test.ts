import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { encodeRle, sampleFile } from '../../src/devices/supernote/fixtures/sample.ts'
import { buildRecord } from '../../src/core.ts'
import type { Device } from '../../src/devices/device.ts'
import { DEVICES } from '../../src/devices/index.ts'
import { desktopFolder } from '../../src/devices/remarkable/fixtures/desktop.ts'
import { supernoteFacts } from '../../src/devices/supernote/files.ts'
import { gray, type Gray } from '../../src/ink/raster.ts'
import { closeMain, main, scanMarks, summary, type ScannedPdf } from './scan-marks.ts'

const [WIDTH, HEIGHT] = [1404, 1872]

/** A page of ink: one bar, `down` pixels from the top. */
function ink(down: number): Gray {
  const picture = gray(WIDTH, HEIGHT)
  for (let y = down; y < down + 6; y++) picture.data.fill(0, y * WIDTH + 200, y * WIDTH + 400)
  return picture
}

/** Writes a three-page PDF and the marks on it: `marks` maps a page number to its ink. */
async function marked(pdf: string, marks: Record<number, Gray>, at = '2026-12-01T10:00:00Z'): Promise<void> {
  if (!existsSync(pdf)) {
    const doc = await PDFDocument.create()
    const font = await doc.embedFont(StandardFonts.Helvetica)
    for (const words of ['One', 'Two', 'Done']) doc.addPage([351, 468]).drawText(words, { x: 40, y: 400, size: 12, font })
    writeFileSync(pdf, await doc.save())
  }
  const pages = Object.keys(marks).map(Number).sort((a, b) => a - b)
  writeFileSync(`${pdf}.mark`, sampleFile({ pdfPages: pages, pages: pages.map((n) => ({ layers: [{ name: 'MAINLAYER', type: 'MARK', content: encodeRle(marks[n]) }] })) }))
  utimesSync(`${pdf}.mark`, new Date(at), new Date(at))
}

/** A drive on disk with a proofs folder, a copies folder and the sent folder. */
function drive(): { top: string; proofs: string; study: string; sent: string; state: string; out: string } {
  const top = mkdtempSync(join(tmpdir(), 'freehand-scan-test-'))
  const at = (...parts: string[]): string => { mkdirSync(join(top, ...parts), { recursive: true }); return join(top, ...parts) }
  return { top, proofs: at('Supernote', 'Document', 'proofs'), study: at('Supernote', 'Document', 'study'), sent: at('freehand', 'sent'), state: join(top, 'state'), out: join(top, 'out') }
}

/** The record of a proof sent as `title`, round 1, in the sent folder. */
function sent(dir: string, title: string, pages = 3): string {
  const record = buildRecord({ title, mode: 'proof', round: 1, date: '2026-12-01', sentAt: '2026-12-01T09:00:00Z', source: { label: 'plan.md', kind: 'file', path: 'plan.md' }, version: 'v1', pages, images: [], sha256: null, madeBy: 'freehand-render' })
  writeFileSync(join(dir, `${record.name}.json`), JSON.stringify(record))
  return record.name
}

const states = (scanned: ScannedPdf[]): (string | undefined)[][] => scanned.map((s) => s.pages.map((p) => `${p.page}:${p.state}`))

test('every marked PDF is listed, with what it was sent as and whether it is ready to apply', async () => {
  const d = drive()
  const name = sent(d.sent, 'Plan')
  await marked(join(d.proofs, 'Plan - proof 1.pdf'), { 1: ink(100), 3: ink(900) })
  await marked(join(d.study, 'Reading.pdf'), { 2: ink(300) }, '2026-12-03T10:00:00Z')
  writeFileSync(join(d.study, 'Unmarked.pdf'), 'no marks beside this one')
  writeFileSync(join(d.study, 'Gone.pdf.mark'), 'marks with no PDF beside them')

  const scanned = await scanMarks({ folders: [join(d.top, 'Supernote', 'Document')], sent: d.sent, drive: d.top })
  assert.deepEqual(scanned.map((s) => [s.pdf, s.marked_at, s.pages.map((p) => p.page)]), [
    [join(d.proofs, 'Plan - proof 1.pdf'), '2026-12-01T10:00:00+00:00', [1, 3]],
    [join(d.study, 'Reading.pdf'), '2026-12-03T10:00:00+00:00', [2]],
  ])
  const [proof, copy] = scanned
  assert.deepEqual([proof.title, proof.mode, proof.round, proof.version, proof.record, proof.done_page, proof.done_page_marked, proof.applied, proof.ready],
    ['Plan', 'proof', 1, 'v1', name, 3, true, false, true])
  assert.deepEqual([copy.title, copy.done_page, copy.ready, copy.pages[0].state, copy.pages[0].picture], [undefined, undefined, undefined, undefined, undefined], 'a PDF Freehand has no record of is still listed')
  assert.match(proof.pages[0].fingerprint, /^[0-9a-f]{16}$/)
  assert.ok(!existsSync(d.out) && !existsSync(d.state), 'listing writes nothing')
  assert.deepEqual(summary(scanned), [
    'Plan - proof 1.pdf: 2 pages marked | last marked 2026-12-01 | proof 1 | Done page marked: ready to apply',
    'Reading.pdf: 1 page marked | last marked 2026-12-03',
  ])

  writeFileSync(join(d.sent, `${name}.applied.json`), JSON.stringify({ applied: '2026-12-04', edits: 2, waiting: [] }))
  const [closed] = await scanMarks({ folders: [d.proofs], sent: d.sent })
  assert.deepEqual([closed.applied, closed.ready], ['2026-12-04', false], 'an applied round is not ready again')
})

test('--since keeps the pages that changed on or after a day', async () => {
  const d = drive()
  await marked(join(d.proofs, 'Old.pdf'), { 1: ink(100) }, '2026-11-20T10:00:00Z')
  await marked(join(d.proofs, 'New.pdf'), { 2: ink(100) }, '2026-12-03T10:00:00Z')
  const scanned = await scanMarks({ folders: [d.proofs], since: '2026-12-01' })
  assert.deepEqual(scanned.map((s) => s.pdf), [join(d.proofs, 'New.pdf')])
  await assert.rejects(scanMarks({ folders: [d.proofs], since: 'last week' }), { message: '--since takes a day as YYYY-MM-DD, not "last week"' })
})

test('with a state folder, a page is new, changed or unchanged since it was last drawn', async () => {
  const d = drive()
  const pdf = join(d.proofs, 'Plan - proof 1.pdf')
  const o = { folders: [d.proofs], drive: d.top, state: d.state }
  await marked(pdf, { 1: ink(100) }, '2026-12-01T10:00:00Z')

  assert.deepEqual(states(await scanMarks(o)), [['1:new']])
  assert.deepEqual(states(await scanMarks(o)), [['1:new']], 'a listing is not a reading: the page is still new')

  const [first] = await scanMarks({ ...o, out: d.out })
  assert.deepEqual(readdirSync(join(d.out, 'supernote-document-proofs-plan-proof-1')), ['page-1.png'])
  assert.equal(first.pages[0].page_text, 'One')
  const kept = JSON.parse(readFileSync(join(d.state, 'supernote-document-proofs-plan-proof-1.json'), 'utf8')) as { pdf: string; pages: Record<string, { changed_at: string }> }
  assert.deepEqual([kept.pdf, kept.pages['1'].changed_at], ['Supernote/Document/proofs/Plan - proof 1.pdf', '2026-12-01T10:00:00+00:00'], 'remembered by its path on the drive, with no word of what the marks say')
  assert.deepEqual(states(await scanMarks(o)), [['1:unchanged']])

  // More ink on page 1 and a first mark on page 2, two days later.
  await marked(pdf, { 1: ink(500), 2: ink(100) }, '2026-12-03T10:00:00Z')
  const [again] = await scanMarks({ ...o, out: d.out })
  assert.deepEqual(states([again]), [['1:changed', '2:new']])
  assert.deepEqual(again.pages.map((p) => p.changed_at.slice(0, 10)), ['2026-12-03', '2026-12-03'])

  // A third page, later still: only it is drawn, and the others keep the day they changed.
  await marked(pdf, { 1: ink(500), 2: ink(100), 3: ink(900) }, '2026-12-05T10:00:00Z')
  const [third] = await scanMarks({ ...o, out: join(d.top, 'out-3') })
  assert.deepEqual(states([third]), [['1:unchanged', '2:unchanged', '3:new']])
  assert.deepEqual(third.pages.map((p) => [p.changed_at.slice(0, 10), !!p.picture]), [['2026-12-03', false], ['2026-12-03', false], ['2026-12-05', true]])
  assert.deepEqual(states(await scanMarks({ ...o, since: '2026-12-04' })), [['3:unchanged']], 'with the state, --since goes by each page')
})

test('--against compares with the state as it was at a commit, and changes nothing', async () => {
  const d = drive()
  const pdf = join(d.proofs, 'Plan - proof 1.pdf')
  const o = { folders: [d.proofs], drive: d.top, state: d.state }
  const git = (...args: string[]): string => execFileSync('git', ['-C', d.state, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' })

  await marked(pdf, { 1: ink(100) })
  await scanMarks({ ...o, out: d.out })
  git('init', '-q')
  git('add', '.')
  git('commit', '-qm', 'first')
  const first = git('rev-parse', 'HEAD').trim()

  await marked(pdf, { 1: ink(100), 2: ink(300) }, '2026-12-03T10:00:00Z')
  await scanMarks({ ...o, out: d.out })
  assert.deepEqual(states(await scanMarks(o)), [['1:unchanged', '2:unchanged']])
  const before = readFileSync(join(d.state, 'supernote-document-proofs-plan-proof-1.json'), 'utf8')
  assert.deepEqual(states(await scanMarks({ ...o, against: first, out: join(d.top, 'out-2') })), [['1:unchanged', '2:new']])
  assert.equal(readFileSync(join(d.state, 'supernote-document-proofs-plan-proof-1.json'), 'utf8'), before)

  await assert.rejects(scanMarks({ ...o, against: 'nope' }), /has no commit "nope"/)
  await assert.rejects(scanMarks({ folders: [d.proofs], against: first }), { message: '--against compares with a state folder as it was: give --state too' })
})

test('two PDFs with one name keep their own state, and a file that is not marks says so', async () => {
  const d = drive()
  mkdirSync(join(d.study, 'a'))
  mkdirSync(join(d.study, 'b'))
  await marked(join(d.study, 'a', 'README.pdf'), { 1: ink(100) })
  await marked(join(d.study, 'b', 'README.pdf'), { 2: ink(100) })
  writeFileSync(join(d.study, 'Broken.pdf'), 'x')
  writeFileSync(join(d.study, 'Broken.pdf.mark'), 'x'.repeat(100))
  const o = { folders: [d.study], state: d.state, out: d.out }
  const scanned = await scanMarks(o)
  assert.deepEqual(scanned.map((x) => !!x.problem), [false, false, true], 'the one that could not be read is listed with why')
  assert.deepEqual(states(scanned), [['1:new'], ['2:new'], []])
  assert.deepEqual(readdirSync(d.state), ['study-a-readme.json', 'study-b-readme.json'])
  assert.deepEqual(states(await scanMarks(o)), [['1:unchanged'], ['2:unchanged'], []])
})

test('the command takes its folders from the config, and says what is wrong with its arguments', async () => {
  const d = drive()
  await marked(join(d.proofs, 'Plan - proof 1.pdf'), { 3: ink(900) })
  sent(d.sent, 'Plan')
  writeFileSync(join(d.top, 'freehand', 'settings.json'), JSON.stringify({ freehand: 1, documents: { folder: 'Supernote/Document' }, proofs: { folder: 'Supernote/Document/proofs' }, copies: { folder: 'Supernote/Document/study' }, sent: { folder: 'freehand/sent' } }))
  mkdirSync(join(d.top, 'Supernote', 'Note'), { recursive: true })
  const config = join(d.top, 'config.yml')
  writeFileSync(config, `drive: ${d.top}\nnotebooks: [Supernote/Note]\n`)

  const printed: string[] = []
  const said: string[] = []
  assert.equal(await main(['--config', config], (l) => printed.push(l), (l) => said.push(l)), 0)
  assert.deepEqual(said, ['Plan - proof 1.pdf: 1 page marked | last marked 2026-12-01 | proof 1 | Done page marked: ready to apply'])
  assert.equal((JSON.parse(printed[0]) as ScannedPdf[])[0].ready, true)

  await marked(join(d.study, 'A book.pdf'), { 1: ink(100) })
  assert.equal(await main(['--config', config], (l) => printed.push(l), () => {}), 0)
  assert.equal((JSON.parse(printed[1]) as ScannedPdf[]).length, 1, 'with no folder named, only what Freehand sent')
  assert.equal(await main(['--config', config, join(d.top, 'Supernote', 'Document')], (l) => printed.push(l), () => {}), 0)
  assert.deepEqual((JSON.parse(printed[2]) as ScannedPdf[]).map((s) => s.title), ['Plan', undefined], 'a folder named is listed whole')

  assert.equal(await main(['--config', config, '--since', '2026-12-02'], () => {}, (l) => said.push(l)), 0)
  assert.equal(said.at(-1), 'no marks found')
  assert.equal(await main(['--nope'], () => {}, (l) => said.push(l)), 2)
  assert.equal(said.at(-1), 'freehand marks scan: unrecognized argument: --nope')
  assert.equal(await main(['--config', config, join(d.top, 'nowhere')], () => {}, (l) => said.push(l)), 2)
  assert.equal(said.at(-1), `nothing at ${join(d.top, 'nowhere')}`)
})

test('close writes the round\'s applied file once, and only for a proof Freehand sent', async () => {
  const d = drive()
  const pdf = join(d.proofs, 'Plan - proof 1.pdf')
  await marked(pdf, { 3: ink(900) })
  const name = sent(d.sent, 'Plan')
  const said: string[] = []
  const say = (l: string): void => { said.push(l) }

  assert.equal(closeMain([pdf, '--sent', d.sent, '--edits', '4', '--waiting', 'Risks: "one too many?"'], () => {}, say), 0)
  assert.equal(said.at(-1), `closed ${name}`)
  const applied = JSON.parse(readFileSync(join(d.sent, `${name}.applied.json`), 'utf8')) as Record<string, unknown>
  assert.deepEqual({ ...applied, applied: typeof applied.applied }, { applied: 'string', edits: 4, waiting: ['Risks: "one too many?"'], pull_request: null, merge_commit: null })
  assert.equal((await scanMarks({ folders: [d.proofs], sent: d.sent }))[0].ready, false)

  assert.equal(closeMain([pdf, '--sent', d.sent], () => {}, say), 2)
  assert.match(said.at(-1)!, /is already closed/)
  assert.equal(closeMain([join(d.study, 'A book.pdf'), '--sent', d.sent], () => {}, say), 2)
  assert.match(said.at(-1)!, /^no record of A book\.pdf/)
  assert.equal(closeMain([pdf, '--sent', d.sent, '--edits', 'some'], () => {}, say), 2)
  assert.equal(said.at(-1), '--edits takes a number, not "some"')
})

test('another device\'s marks are found, read and listed through its profile, with no special case for a Supernote', async () => {
  const d = drive()
  // A made-up device: marks are two files beside the PDF: `<pdf>.ink` (strokes) and `<pdf>.ink.json` (which page they are on).
  const other: Device = {
    ...supernoteFacts, name: 'other',
    inkFiles: (name) => /\.ink$/i.test(name),
    marksFor: (pdf) => [`${pdf}.ink`, `${pdf}.ink.json`],
    marksOf: (name) => (/\.ink$/i.test(name) ? name.replace(/\.ink$/i, '') : null),
    reader: {
      notebook: () => { throw new Error('no notebooks here') },
      marks: (doc) => {
        assert.deepEqual(doc.files().map((f) => f.replace(/^.*\.pdf/, '')), ['.ink', '.ink.json'], 'the reader is handed every file the device named')
        const { page } = JSON.parse(Buffer.from(doc.read(doc.files()[1])).toString('utf8')) as { page: number }
        return [{ page, picture: () => ink(100), recognition: () => '' }]
      },
    },
  }
  const pdf = join(d.study, 'Reading.pdf')
  await marked(pdf, { 1: ink(100) }) // makes the PDF, and a Supernote's .mark beside it, which `other` must ignore
  writeFileSync(`${pdf}.ink`, 'strokes')
  writeFileSync(`${pdf}.ink.json`, JSON.stringify({ page: 2 }))
  utimesSync(`${pdf}.ink`, new Date('2026-12-05T10:00:00Z'), new Date('2026-12-05T10:00:00Z'))
  utimesSync(`${pdf}.ink.json`, new Date('2026-12-06T10:00:00Z'), new Date('2026-12-06T10:00:00Z'))

  const scanned = await scanMarks({ folders: [d.study], device: other })
  assert.deepEqual(scanned.map((s) => [s.pdf, s.marked_at, s.pages.map((p) => p.page)]), [[pdf, '2026-12-06T10:00:00+00:00', [2]]], 'the newest of its files is when it was marked')
  assert.deepEqual((await scanMarks({ folders: [`${pdf}.ink`], device: other })).map((s) => s.pdf), [pdf], 'a marks file named is found the same way')
  assert.deepEqual((await scanMarks({ folders: [d.study] })).map((s) => s.pages.map((p) => p.page)), [[1]], 'and a Supernote still reads its own')
})

test("a reMarkable's marks are read from the desktop app's folder: PDFs by the names the tablet shows, drawn over the PDF it carries, and the folder is never written", async () => {
  const desktop = await desktopFolder()
  const top = mkdtempSync(join(tmpdir(), 'freehand-scan-rm-'))
  const sentDir = join(top, 'sent')
  mkdirSync(sentDir)
  // Freehand sent this proof to the tablet; the record names the PDF as the tablet shows it.
  const record = buildRecord({ title: 'Reading', mode: 'proof', round: 1, date: '2026-12-01', sentAt: '2026-12-01T09:00:00Z', source: { label: 'plan.md', kind: 'file', path: 'plan.md' }, version: 'v1', pages: 2, images: [], sha256: null, madeBy: 'freehand-render' })
  assert.equal(record.pdf, 'Reading - proof 1.pdf')
  writeFileSync(join(sentDir, `${record.name}.json`), JSON.stringify(record))
  const before = readdirSync(desktop, { recursive: true }).sort()
  const mtimes = readdirSync(desktop).map((f) => statSync(join(desktop, f)).mtimeMs)

  const device = DEVICES.remarkable
  const scanned = await scanMarks({ folders: [desktop], sent: sentDir, device, state: join(top, 'state'), out: join(top, 'out') })
  assert.deepEqual(scanned.map((s) => [basename(s.pdf), s.pages.map((p) => p.page), s.title, s.mode, s.round, s.marked_at]),
    [['Reading - proof 1.pdf', [2], 'Reading', 'proof', 1, '2025-12-14T08:13:20+00:00']], 'the PDF with ink only: not the unmarked one, the notebook or the trash')
  assert.equal(scanned[0].pages[0].state, 'new')
  const picture = scanned[0].pages[0].picture!
  assert.ok(existsSync(picture) && picture.startsWith(join(top, 'out')), 'drawn over the PDF the document carries')
  assert.deepEqual(summary(scanned), ['Reading - proof 1.pdf: 1 page marked | last marked 2025-12-14 | new 1 | changed 0 | unchanged 0 | proof 1 | Done page marked: ready to apply'], "the Done page is the last, and it has ink: ready, as for a Supernote")
  assert.deepEqual(states(await scanMarks({ folders: [desktop], device, state: join(top, 'state') })), [['2:unchanged']], 'drawn once, so seen')
  assert.deepEqual(readdirSync(desktop, { recursive: true }).sort(), before)
  assert.deepEqual(readdirSync(desktop).map((f) => statSync(join(desktop, f)).mtimeMs), mtimes, 'the desktop app\'s folder is read only')

  await assert.rejects(scanMarks({ folders: [join(desktop, 'pdf1.pdf')], device }), /is a file: a remarkable's marks are found in a folder/)
  await assert.rejects(scanMarks({ folders: [join(top, 'nothing')], device }), /nothing at/)
  assert.deepEqual(await scanMarks({ folders: [desktop], device, exclude: ['reading - proof 1'] }), [], 'a PDF the person left out stays out')
})
