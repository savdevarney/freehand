import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { pdfOfPages } from '../src/devices/remarkable/fixtures/desktop.ts'
import { FakeCloud } from '../src/devices/remarkable/send/fixtures/fake-cloud.ts'
import { diskStore, entryOnDisk, lastFingerprint, localFolders, openTablet, placeBatches, placeBatchesOnTablet, sendRoute, stamp, tabletPath } from './place.ts'
import { placeEntry, type PaperEntry } from '../src/place.ts'

/** A synced drive on disk, with a settings.json naming its folders by path, as the script's does. */
function drive(): string {
  const top = mkdtempSync(join(tmpdir(), 'freehand-drive-'))
  for (const f of ['Supernote/Document/proofs', 'Supernote/Document/study', 'freehand/sent']) mkdirSync(join(top, f), { recursive: true })
  writeFileSync(join(top, 'freehand', 'settings.json'), JSON.stringify({
    freehand: 1, tablet: 'supernote', timeZone: 'America/Los_Angeles',
    documents: { folder: 'Supernote/Document', folderId: 'D' }, proofs: { folder: 'Supernote/Document/proofs', folderId: 'P' },
    copies: { folder: 'Supernote/Document/study', folderId: 'C' }, sent: { folder: 'freehand/sent', folderId: 'S' },
  }))
  return top
}

/** A record in sent saying Freehand placed the PDF at `path` on an earlier send. */
function placedEarlier(top: string, path: string): void {
  writeFileSync(join(top, 'freehand/sent', `${basename(path, '.pdf')} (copy 1, 2026-11-01).json`), JSON.stringify({ freehand: 1, pdf_path: path }))
}

const entry = (file: string, mode: 'copy' | 'proof', setting: 'documents' | 'copies' | 'proofs', under: string[], name: string): PaperEntry => ({
  file, source: 'notes: a.md', mode, path: `x/${name}`, folder: { path: '', id: '', setting }, under, name,
  record: file.replace('.pdf', '.json'), snapshot: file.replace('.pdf', '.md'), record_name: name.replace('.pdf', ''),
})

function batch(entries: PaperEntry[], files: Record<string, string>): string {
  const out = mkdtempSync(join(tmpdir(), 'freehand-out-'))
  mkdirSync(join(out, '1'))
  writeFileSync(join(out, '1', 'paper-batch.json'), JSON.stringify({ paper: 1, artifact: 'local-abc-1', commit: 'abc', created: 'now', entries }))
  for (const [name, text] of Object.entries(files)) writeFileSync(join(out, '1', name), text)
  return out
}

test('settings.json folder paths, found on disk under the drive', () => {
  const top = drive()
  const f = localFolders(top)
  assert.deepEqual([f.documents, f.proofs, f.copies, f.sent, f.kept, f.timeZone],
    [join(top, 'Supernote/Document'), join(top, 'Supernote/Document/proofs'), join(top, 'Supernote/Document/study'), join(top, 'freehand/sent'), join(top, 'freehand/kept'), 'America/Los_Angeles'])
})

test("a folder paper.yml names by Drive ID is found by its path in the drive, and never anywhere else on the computer", () => {
  const top = drive()
  const elsewhere = mkdtempSync(join(tmpdir(), 'freehand-elsewhere-'))
  const named = (path: string, id: string): PaperEntry => ({ ...entry('001.pdf', 'copy', 'copies', [], 'Notes.pdf'), folder: { path, id } })
  const files = { '001.pdf': '%PDF copy', '001.json': '{"freehand":1}', '001.md': 'words' }

  // A real Drive ID: the disk uses the path beside it.
  placeBatches(batch([named('Supernote/Document/study', '1AbCdEf')], files), localFolders(top), () => {})
  assert.equal(readFileSync(join(top, 'Supernote/Document/study/Notes.pdf'), 'utf8'), '%PDF copy')

  // A path on this computer in the ID's place, or a path that climbs out of the drive: refused, and nothing is written.
  for (const e of [named('study', elsewhere), named(elsewhere, 'x'), named('../' + elsewhere.split('/').pop(), 'x'), named('Supernote/../../..', 'x')]) {
    assert.throws(() => placeBatches(batch([e], files), localFolders(top), () => {}), /not a folder inside|no folder at/, JSON.stringify(e.folder))
  }
  assert.deepEqual(readdirSync(elsewhere), [])
  assert.equal(entryOnDisk(entry('001.pdf', 'copy', 'copies', [], 'Notes.pdf'), top).folder.id, '', 'a folder named by setting is left as it is')
})

test('a proof is a new file; a copy goes in its folder; records and snapshots are filed in sent', () => {
  const top = drive()
  const out = batch([entry('001.pdf', 'proof', 'proofs', [], 'plan - proof 1.pdf'), entry('002.pdf', 'copy', 'documents', ['study', 'freehand'], 'Start local.pdf')],
    { '001.pdf': '%PDF proof', '001.json': '{"freehand":1}', '001.md': 'words', '002.pdf': '%PDF copy', '002.json': '{"freehand":1}', '002.md': 'more' })
  const placed = placeBatches(out, localFolders(top), () => {})
  assert.equal(placed.length, 2)
  assert.equal(readFileSync(join(top, 'Supernote/Document/proofs/plan - proof 1.pdf'), 'utf8'), '%PDF proof')
  assert.equal(readFileSync(join(top, 'Supernote/Document/study/freehand/Start local.pdf'), 'utf8'), '%PDF copy')
  const rec = JSON.parse(readFileSync(join(top, 'freehand/sent/plan - proof 1.json'), 'utf8'))
  assert.equal(rec.pdf_path, join(top, 'Supernote/Document/proofs/plan - proof 1.pdf'))
  assert.equal(readFileSync(join(top, 'freehand/sent/Start local.md'), 'utf8'), 'more')
})

test('a copy with marks is kept before it is rewritten; the .mark stays beside the new pages', () => {
  const top = drive()
  const study = join(top, 'Supernote/Document/study')
  writeFileSync(join(study, 'Reading.pdf'), '%PDF old')
  writeFileSync(join(study, 'Reading.pdf.mark'), 'ink')
  placedEarlier(top, join(study, 'Reading.pdf'))
  const out = batch([entry('001.pdf', 'copy', 'copies', [], 'Reading.pdf')], { '001.pdf': '%PDF new', '001.json': '{}', '001.md': '' })
  const [{ placed }] = placeBatches(out, localFolders(top), () => {})
  assert.equal(readFileSync(join(study, 'Reading.pdf'), 'utf8'), '%PDF new')
  assert.equal(readFileSync(join(study, 'Reading.pdf.mark'), 'utf8'), 'ink')
  assert.match(String(placed.kept), /^kept\/Reading\/\d{4}-\d\d-\d\dT\d{6}( \(\d\))?$/)
  const kept = join(top, 'freehand', String(placed.kept))
  assert.deepEqual(readdirSync(kept).sort(), ['Reading.pdf', 'Reading.pdf.mark'])
  assert.equal(readFileSync(join(kept, 'Reading.pdf'), 'utf8'), '%PDF old')
})

test('marked copies kept within the same second never overwrite each other', () => {
  const top = drive()
  const f = localFolders(top)
  const study = f.copies
  writeFileSync(join(study, 'Reading.pdf'), '%PDF v0')
  writeFileSync(join(study, 'Reading.pdf.mark'), 'ink')
  placedEarlier(top, join(study, 'Reading.pdf'))
  const keptAt: string[] = []
  for (const v of [1, 2, 3]) {
    const out = batch([entry('001.pdf', 'copy', 'copies', [], 'Reading.pdf')], { '001.pdf': `%PDF v${v}`, '001.json': '{}', '001.md': '' })
    keptAt.push(String(placeBatches(out, f, () => {})[0].placed.kept))
  }
  assert.equal(new Set(keptAt).size, 3, 'each kept copy has a place of its own')
  assert.deepEqual(keptAt.map((k) => readFileSync(join(top, 'freehand', k, 'Reading.pdf'), 'utf8')), ['%PDF v0', '%PDF v1', '%PDF v2'])
})

test('a copy without marks is simply rewritten, and nothing is kept', () => {
  const top = drive()
  writeFileSync(join(top, 'Supernote/Document/study/Plain.pdf'), '%PDF old')
  placedEarlier(top, join(top, 'Supernote/Document/study/Plain.pdf'))
  const out = batch([entry('001.pdf', 'copy', 'copies', [], 'Plain.pdf')], { '001.pdf': '%PDF new', '001.json': '{}', '001.md': '' })
  assert.equal(placeBatches(out, localFolders(top), () => {})[0].placed.kept, false)
  assert.ok(!existsSync(join(top, 'freehand/kept')))
})

test("a PDF Freehand didn't place is never replaced: the copy goes beside it under a name of its own", () => {
  const top = drive()
  const f = localFolders(top)
  const mine = join(f.copies, 'Reading.pdf')
  writeFileSync(mine, '%PDF the person\'s own')
  writeFileSync(`${mine}.mark`, 'their ink')
  const said: string[] = []
  const send = (pdf: string, fingerprint: string, round: number): ReturnType<typeof placeBatches> =>
    placeBatches(batch([{ ...entry('001.pdf', 'copy', 'copies', [], 'Reading.pdf'), record_name: `Reading (copy ${round}, 2026-12-0${round})`, fingerprint }],
      { '001.pdf': pdf, '001.json': '{}', '001.md': `words ${round}` }), f, (s) => said.push(s))

  const first = send('%PDF one', 'aaaa', 1)
  assert.equal(first[0].placed.renamed, 'Reading (2).pdf')
  assert.equal(readFileSync(mine, 'utf8'), "%PDF the person's own", 'their file is untouched')
  assert.equal(readFileSync(`${mine}.mark`, 'utf8'), 'their ink')
  assert.equal(readFileSync(join(f.copies, 'Reading (2).pdf'), 'utf8'), '%PDF one')
  assert.match(said.at(-1) ?? '', /as "Reading \(2\)\.pdf", because a PDF of that name is already there/)
  assert.equal(JSON.parse(readFileSync(join(f.sent, 'Reading (copy 1, 2026-12-01).json'), 'utf8')).pdf_path, join(f.copies, 'Reading (2).pdf'))

  // The next send finds its own copy again: it is rewritten there, and theirs is still not touched.
  const second = send('%PDF two', 'bbbb', 2)
  assert.equal(second[0].placed.renamed, 'Reading (2).pdf')
  assert.equal(readFileSync(join(f.copies, 'Reading (2).pdf'), 'utf8'), '%PDF two')
  assert.equal(readFileSync(mine, 'utf8'), "%PDF the person's own")
  assert.deepEqual(readdirSync(f.copies).sort(), ['Reading (2).pdf', 'Reading.pdf', 'Reading.pdf.mark'])
})

test('unsafe names and folders are refused, as in the script', () => {
  const top = drive()
  assert.throws(() => placeBatches(batch([entry('001.pdf', 'copy', 'copies', ['..'], 'x.pdf')], { '001.pdf': '' }), localFolders(top), () => {}), /not a folder path/)
  assert.throws(() => placeBatches(batch([entry('001.pdf', 'copy', 'copies', [], 'x.txt')], { '001.pdf': '' }), localFolders(top), () => {}), /not a PDF name/)
})

test('the kept folder is stamped in the person\'s time zone', () => {
  assert.equal(stamp('America/Los_Angeles', new Date('2026-12-04T20:05:00Z')), '2026-12-04T120500')
  assert.equal(stamp('UTC', new Date('2026-12-04T20:05:00Z')), '2026-12-04T200500')
})

test('render --place: a proof goes to proofs and is never written over; a copy goes under the documents folder', async () => {
  const { placeRendered } = await import('./place.ts')
  const top = drive()
  const dir = mkdtempSync(join(tmpdir(), 'freehand-rendered-'))
  writeFileSync(join(dir, 'Plan - proof 1.pdf'), '%PDF proof')
  writeFileSync(join(dir, 'Plan (proof 1, 2026-12-04).json'), '{"freehand":1}')
  writeFileSync(join(dir, 'Plan (proof 1, 2026-12-04).md'), 'words')
  const p = placeRendered(join(dir, 'Plan - proof 1.pdf'), 'Plan (proof 1, 2026-12-04)', 'proof', localFolders(top), null, () => {})
  assert.equal(p.fileId, join(top, 'Supernote/Document/proofs/Plan - proof 1.pdf'))
  assert.ok(existsSync(join(top, 'freehand/sent/Plan (proof 1, 2026-12-04).json')))
  // Placed again (a run stopped before recording it): the proof on the device, maybe marked, is kept.
  writeFileSync(join(top, 'Supernote/Document/proofs/Plan - proof 1.pdf'), '%PDF marked on the device')
  const again = placeRendered(join(dir, 'Plan - proof 1.pdf'), 'Plan (proof 1, 2026-12-04)', 'proof', localFolders(top), null, () => {})
  assert.equal(again.already, true)
  assert.equal(readFileSync(join(top, 'Supernote/Document/proofs/Plan - proof 1.pdf'), 'utf8'), '%PDF marked on the device')
  writeFileSync(join(dir, 'Notes.pdf'), '%PDF copy')
  writeFileSync(join(dir, 'Notes.json'), '{}')
  writeFileSync(join(dir, 'Notes.md'), '')
  const c = placeRendered(join(dir, 'Notes.pdf'), 'Notes', 'copy', localFolders(top), 'study/new', () => {})
  assert.equal(c.fileId, join(top, 'Supernote/Document/study/new/Notes.pdf'))
})

test('a record and its snapshot are written once: the same words again are fine, different words are refused', async () => {
  const { placeRendered } = await import('./place.ts')
  const top = drive()
  const sent = join(top, 'freehand/sent')
  const rendered = (words: string): string => {
    const dir = mkdtempSync(join(tmpdir(), 'freehand-rendered-'))
    writeFileSync(join(dir, 'Plan - proof 1.pdf'), `%PDF ${words}`)
    writeFileSync(join(dir, 'Plan (proof 1, 2026-12-04).json'), JSON.stringify({ freehand: 1, words }))
    writeFileSync(join(dir, 'Plan (proof 1, 2026-12-04).md'), words)
    return join(dir, 'Plan - proof 1.pdf')
  }
  placeRendered(rendered('first words'), 'Plan (proof 1, 2026-12-04)', 'proof', localFolders(top), null, () => {})
  const record = readFileSync(join(sent, 'Plan (proof 1, 2026-12-04).json'), 'utf8')
  // The same send again (a run that stopped partway): nothing changes.
  placeRendered(rendered('first words'), 'Plan (proof 1, 2026-12-04)', 'proof', localFolders(top), null, () => {})
  assert.equal(readFileSync(join(sent, 'Plan (proof 1, 2026-12-04).json'), 'utf8'), record)
  // Other words under the same name: refused, and the record, the snapshot and the proof stay as they were.
  assert.throws(() => placeRendered(rendered('changed words'), 'Plan (proof 1, 2026-12-04)', 'proof', localFolders(top), null, () => {}), /already sent with different words/)
  assert.equal(readFileSync(join(sent, 'Plan (proof 1, 2026-12-04).json'), 'utf8'), record)
  assert.equal(readFileSync(join(sent, 'Plan (proof 1, 2026-12-04).md'), 'utf8'), 'first words')
  assert.equal(readFileSync(join(top, 'Supernote/Document/proofs/Plan - proof 1.pdf'), 'utf8'), '%PDF first words')
  // A snapshot filed without its record (a stop between the two): the record is filed by the next run.
  rmSync(join(sent, 'Plan (proof 1, 2026-12-04).json'))
  placeRendered(rendered('first words'), 'Plan (proof 1, 2026-12-04)', 'proof', localFolders(top), null, () => {})
  assert.ok(existsSync(join(sent, 'Plan (proof 1, 2026-12-04).json')))
})

test('a record name or a --folder that reaches outside its folder is refused before anything is placed', async () => {
  const { placeRendered } = await import('./place.ts')
  const top = drive()
  const dir = mkdtempSync(join(tmpdir(), 'freehand-rendered-'))
  writeFileSync(join(dir, 'Notes.pdf'), '%PDF')
  writeFileSync(join(dir, 'Notes.json'), '{}')
  writeFileSync(join(dir, 'Notes.md'), '')
  assert.throws(() => placeRendered(join(dir, 'Notes.pdf'), 'Notes', 'copy', localFolders(top), '../../elsewhere', () => {}), /--folder is a path under the documents folder/)
  assert.throws(() => placeRendered(join(dir, 'Notes.pdf'), '../Notes', 'copy', localFolders(top), null, () => {}), /not a record name/)
  assert.deepEqual(readdirSync(join(top, 'Supernote/Document/study')), [])
  assert.deepEqual(readdirSync(join(top, 'freehand/sent')), [])
})

test('sending the same thing twice changes nothing: a copy is left as it is, and a proof is not another round', () => {
  const top = drive()
  const f = localFolders(top)
  const said: string[] = []
  const log = (s: string): void => { said.push(s) }
  const sentFiles = (): string[] => readdirSync(f.sent).sort()
  const copy = (round: number, fingerprint: string, date: string): PaperEntry => ({ ...entry('001.pdf', 'copy', 'copies', [], 'A.pdf'), record_name: `A (copy ${round}, ${date})`, fingerprint })
  const files = (pdf: string, words: string): Record<string, string> => ({ '001.pdf': pdf, '001.json': '{"name": "A"}', '001.md': words })

  placeBatches(batch([copy(1, 'aaaa', '2026-12-06')], files('%PDF one', 'words')), f, log)
  assert.equal(JSON.parse(readFileSync(join(f.sent, 'A (copy 1, 2026-12-06).json'), 'utf8')).fingerprint, 'aaaa', 'the record says what the copy was made from')
  writeFileSync(join(f.copies, 'A.pdf.mark'), 'ink')

  // The sender lost its note of what it sent, or a second sender has the same repo: round 1 again, a day later.
  const again = placeBatches(batch([copy(1, 'aaaa', '2026-12-07')], files('%PDF one, made again', 'words')), f, log)
  assert.equal(again[0]?.placed.unchanged, true)
  assert.equal(readFileSync(join(f.copies, 'A.pdf'), 'utf8'), '%PDF one', 'the PDF on the device was not touched')
  assert.ok(!existsSync(f.kept), 'so nothing had to be kept')
  assert.deepEqual(sentFiles(), ['A (copy 1, 2026-12-06).json', 'A (copy 1, 2026-12-06).md'], 'and no second record was filed')
  assert.equal(said.at(-1), 'already current: x/A.pdf')

  // Different words are a new copy, as before.
  const changed = placeBatches(batch([copy(2, 'bbbb', '2026-12-07')], files('%PDF two', 'new words')), f, log)
  assert.ok(!changed[0]?.placed.unchanged)
  assert.equal(readFileSync(join(f.copies, 'A.pdf'), 'utf8'), '%PDF two')
  assert.ok(existsSync(f.kept), 'the marked one was kept first')

  // A copy that is gone from the device is put back, even unchanged.
  rmSync(join(f.copies, 'A.pdf'))
  const back = placeBatches(batch([copy(2, 'bbbb', '2026-12-08')], files('%PDF two', 'new words')), f, log)
  assert.equal(back[0]?.placed.created, true)

  const proof = (round: number, fingerprint: string): PaperEntry => ({ ...entry('001.pdf', 'proof', 'proofs', [], `B - proof ${round}.pdf`), record_name: `B (proof ${round}, 2026-12-06)`, fingerprint })
  placeBatches(batch([proof(1, 'cccc')], files('%PDF proof', 'draft')), f, log)
  const second = placeBatches(batch([proof(2, 'cccc')], files('%PDF proof', 'draft')), f, log)
  assert.equal(second[0]?.placed.unchanged, true)
  assert.ok(!existsSync(join(f.proofs, 'B - proof 2.pdf')), 'the same words are not a second round')
  assert.match(said.at(-1) ?? '', /^not sent again: .* is word for word what the last proof of it was$/)
  assert.equal(placeBatches(batch([proof(2, 'dddd')], files('%PDF proof 2', 'second draft')), f, log)[0]?.placed.created, true, 'new words are')
})

test('a record filed before records kept a fingerprint says nothing, so the copy is written as before', () => {
  const top = drive()
  const f = localFolders(top)
  writeFileSync(join(f.copies, 'A.pdf'), '%PDF old')
  writeFileSync(join(f.sent, 'A (copy 1, 2026-11-01).json'), JSON.stringify({ name: 'A (copy 1, 2026-11-01)', pdf_path: join(f.copies, 'A.pdf') }))
  assert.equal(lastFingerprint(f.sent, 'A (copy 2, 2026-12-06)'), null)
  const e: PaperEntry = { ...entry('001.pdf', 'copy', 'copies', [], 'A.pdf'), record_name: 'A (copy 2, 2026-12-06)', fingerprint: 'aaaa' }
  const r = placeBatches(batch([e], { '001.pdf': '%PDF new', '001.json': '{}', '001.md': 'words' }), f, () => {})
  assert.ok(!r[0]?.placed.unchanged)
  assert.equal(readFileSync(join(f.copies, 'A.pdf'), 'utf8'), '%PDF new')
  assert.equal(lastFingerprint(f.sent, 'A (copy 3, 2026-12-07)'), 'aaaa', 'and from now on it can tell')
})

test('a copy is kept with whatever files its device keeps the marks in, with no special case for a Supernote', () => {
  const top = drive()
  const study = join(top, 'Supernote/Document/study')
  const roots = { documents: study, copies: study, proofs: study, get kept(): string { mkdirSync(join(top, 'kept'), { recursive: true }); return join(top, 'kept') } }
  // A made-up device: a PDF's marks are two files, one beside it and one in a folder named for it.
  const marksFor = (pdf: string): string[] => [`${pdf}.ink`, `${pdf}.ink.json`]
  writeFileSync(join(study, 'Reading.pdf'), '%PDF old')
  writeFileSync(join(study, 'Reading.pdf.ink'), 'strokes')
  writeFileSync(join(study, 'Reading.pdf.ink.json'), '{}')
  writeFileSync(join(study, 'Reading.pdf.mark'), 'a Supernote file, which this device knows nothing of')
  const e = entry('001.pdf', 'copy', 'copies', [], 'Reading.pdf')
  const placed = placeEntry(diskStore, e, Buffer.from('%PDF new'), roots, '2026-12-14T100000', () => null, () => true, marksFor)
  assert.equal(placed.kept, 'kept/Reading/2026-12-14T100000')
  assert.deepEqual(readdirSync(join(top, 'kept/Reading/2026-12-14T100000')).sort(), ['Reading.pdf', 'Reading.pdf.ink', 'Reading.pdf.ink.json'])
  assert.equal(readFileSync(join(study, 'Reading.pdf'), 'utf8'), '%PDF new')
  assert.equal(readFileSync(join(study, 'Reading.pdf.ink'), 'utf8'), 'strokes', 'its marks stay beside the new pages')

  // A copy none of whose marks files are there is not kept at all.
  writeFileSync(join(study, 'Plain.pdf'), '%PDF old')
  const plain = placeEntry(diskStore, entry('002.pdf', 'copy', 'copies', [], 'Plain.pdf'), Buffer.from('%PDF new'), roots, '2026-12-14T100001', () => null, () => true, marksFor)
  assert.equal(plain.kept, false)
})

// A device that is sent to directly: a reMarkable --------------------------------------------------------

/** A home with `~/.freehand/remarkable.json`, if paired; nothing else. */
function home(paired: boolean): string {
  const dir = mkdtempSync(join(tmpdir(), 'freehand-home-'))
  if (paired) {
    mkdirSync(join(dir, '.freehand'))
    writeFileSync(join(dir, '.freehand', 'remarkable.json'), JSON.stringify({ deviceToken: 'DEVICE-TOKEN-SECRET', pairedAt: '2026-12-14T00:00:00Z' }), { mode: 0o600 })
  }
  return dir
}

/** A records folder (the person's own, on disk) and a settings.json for a reMarkable. */
function records(extra: Record<string, unknown> = {}): string {
  const top = mkdtempSync(join(tmpdir(), 'freehand-records-'))
  mkdirSync(join(top, 'freehand'), { recursive: true })
  writeFileSync(join(top, 'freehand', 'settings.json'), JSON.stringify({
    freehand: 1, tablet: 'remarkable', timeZone: 'America/Los_Angeles',
    documents: { folder: 'Freehand' }, proofs: { folder: 'Freehand/proofs' }, copies: { folder: 'Freehand/study' }, sent: { folder: 'freehand/sent' }, ...extra,
  }))
  return top
}

/** A fake of the tablet's USB web page, as a fetch. */
function fakeUsb(listing: unknown[] = [], over: { down?: boolean } = {}): { fetch: typeof fetch; uploads: string[] } {
  const uploads: string[] = []
  const fake = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    if (over.down) throw new Error('connect ECONNREFUSED')
    const url = new URL(String(input))
    if ((init.method ?? 'GET') === 'GET' && url.pathname === '/documents/') return Response.json(listing)
    if (init.method === 'POST' && url.pathname === '/upload') {
      uploads.push(((init.body as FormData).get('file') as File).name)
      return new Response('Upload successful')
    }
    return new Response('', { status: 404 })
  }
  return { fetch: fake as typeof fetch, uploads }
}

test("a reMarkable's settings: folders are the tablet's own, from its top; records are still on disk; the way it is sent to is checked", () => {
  const top = records({ remarkable: { send: 'usb' } })
  const f = localFolders(top)
  assert.deepEqual([f.documents, f.proofs, f.copies, f.kept, f.sent, f.tablet, f.send], ['/Freehand', '/Freehand/proofs', '/Freehand/study', '/Freehand/kept', join(top, 'freehand/sent'), 'remarkable', 'usb'])
  assert.equal(localFolders(records()).send, undefined, 'no setting: chosen when it is sent, by whether it is paired')
  writeFileSync(join(top, 'freehand', 'settings.json'), JSON.stringify({ freehand: 1, tablet: 'remarkable', proofs: { folder: 'a' }, copies: { folder: 'b' }, sent: { folder: 'c' }, remarkable: { send: 'wifi' } }))
  assert.throws(() => localFolders(top), /"remarkable.send" must be "cloud" or "usb"/)
  assert.throws(() => tabletPath('Freehand/../etc'), /not a folder path/)
  assert.equal(tabletPath('/a//b/'), '/a/b')
  // A Supernote's settings are what they were: paths on disk.
  const top2 = drive()
  assert.deepEqual([localFolders(top2).proofs, localFolders(top2).kept, localFolders(top2).send], [join(top2, 'Supernote/Document/proofs'), join(top2, 'freehand/kept'), undefined])
})

test('the way it is sent to: what settings.json says, else the cloud when this computer is paired, else the cable', () => {
  assert.equal(sendRoute({ send: 'usb' }, home(true)), 'usb')
  assert.equal(sendRoute({ send: 'cloud' }, home(false)), 'cloud')
  assert.equal(sendRoute({}, home(true)), 'cloud')
  assert.equal(sendRoute({}, home(false)), 'usb')
})

test('the cloud, not paired: a sentence that says what to do, and nothing is tried', async () => {
  const net = fakeUsb()
  await assert.rejects(openTablet(localFolders(records({ remarkable: { send: 'cloud' } })), { home: home(false), fetch: net.fetch }), /not paired.*freehand remarkable pair/s)
})

test('the cable, tablet not reachable: a sentence that says what to check', async () => {
  const net = fakeUsb([], { down: true })
  await assert.rejects(openTablet(localFolders(records()), { home: home(false), fetch: net.fetch }), /could not reach the reMarkable over USB.*cable is in.*USB web interface/s)
})

test('the cable: a proof goes to the top level and is recorded only once it is sent; the same proof again is not sent twice', async () => {
  const top = records()
  const folders = localFolders(top)
  const net = fakeUsb()
  const tablet = await openTablet(folders, { home: home(false), fetch: net.fetch })
  assert.equal(tablet.via, 'usb')
  const out = batch([entry('001.pdf', 'proof', 'proofs', [], 'Plan - proof 1.pdf')], { '001.pdf': '%PDF proof', '001.json': '{"freehand":1}', '001.md': 'words' })
  const said: string[] = []
  const done = await placeBatchesOnTablet(out, folders, tablet, (l) => said.push(l))
  assert.deepEqual(net.uploads, ['Plan - proof 1.pdf'])
  assert.deepEqual(done.map((d) => d.placed.created), [true])
  assert.deepEqual(readdirSync(folders.sent).sort(), ['Plan - proof 1.json', 'Plan - proof 1.md'], 'filed after the upload')
  assert.match(said.join('\n'), /placed x\/Plan - proof 1.pdf/)

  // The tablet now lists it, so a proof of that name is "already there".
  const again = fakeUsb([{ ID: 'd1', VissibleName: 'Plan - proof 1', Type: 'DocumentType', fileType: 'pdf' }])
  const second = await placeBatchesOnTablet(batch([entry('001.pdf', 'proof', 'proofs', [], 'Plan - proof 1.pdf')], { '001.pdf': '%PDF proof', '001.json': '{"freehand":1}', '001.md': 'words' }), folders, await openTablet(folders, { home: home(false), fetch: again.fetch }), () => {})
  assert.deepEqual([again.uploads, second[0].placed.already], [[], true])
})

test("the cable: a send that fails sends no record, so the next run sends it again; and a reading copy inside a folder says the page can't", async () => {
  const folders = localFolders(records())
  const net = fakeUsb()
  const fail: typeof fetch = (async (input: string | URL | Request, init: RequestInit = {}) => (init.method === 'POST' ? new Response('', { status: 500 }) : net.fetch(input, init))) as typeof fetch
  const tablet = await openTablet(folders, { home: home(false), fetch: fail })
  const out = batch([entry('001.pdf', 'proof', 'proofs', [], 'Plan - proof 1.pdf')], { '001.pdf': '%PDF proof', '001.json': '{"freehand":1}', '001.md': 'words' })
  await assert.rejects(placeBatchesOnTablet(out, folders, tablet, () => {}), /answered 500/)
  assert.equal(existsSync(folders.sent) ? readdirSync(folders.sent).length : 0, 0, 'nothing was recorded as sent')

  const inFolder = batch([entry('001.pdf', 'copy', 'copies', ['Books'], 'Reading.pdf')], { '001.pdf': '%PDF', '001.json': '{}', '001.md': 'w' })
  await assert.rejects(placeBatchesOnTablet(inFolder, folders, await openTablet(folders, { home: home(false), fetch: net.fetch }), () => {}), /no folder "Books".*can't make one/)
})

test('the cloud: a reading copy goes to the tablet through the cloud, in the folder settings.json names, and is recorded once it is there', async () => {
  const fake = new FakeCloud()
  const folders = localFolders(records({ remarkable: { send: 'cloud' } }))
  const tablet = await openTablet(folders, { home: home(true), fetch: fake.fetch as typeof fetch })
  assert.equal(tablet.via, 'cloud')
  const out = batch([entry('001.pdf', 'copy', 'copies', [], 'Reading.pdf')], { '001.json': '{"freehand":1}', '001.md': 'words' })
  writeFileSync(join(out, '1', '001.pdf'), await pdfOfPages(2)) // the cloud counts a PDF's pages
  const done = await placeBatchesOnTablet(out, folders, tablet, () => {})
  assert.equal(done[0].placed.created, true)
  const docs = await fake.client().listDocuments()
  const names = docs.map((d) => d.name).sort()
  assert.deepEqual(names, ['Freehand', 'Reading', 'study'], 'the folders were made along the way, and the PDF shows without ".pdf"')
  const record = JSON.parse(readFileSync(join(folders.sent, 'Reading.json'), 'utf8')) as { pdf_path: string }
  assert.equal(record.pdf_path, done[0].placed.fileId, "the record says where the tablet's own id for it is")
  assert.ok(!JSON.stringify(fake.log).includes('"deviceToken"'))
})

test('the device token is never in what is said when the cloud cannot be reached', async () => {
  const folders = localFolders(records({ remarkable: { send: 'cloud' } }))
  const refuse: typeof fetch = (async () => new Response('DEVICE-TOKEN-SECRET went wrong', { status: 500 })) as typeof fetch
  await assert.rejects(openTablet(folders, { home: home(true), fetch: refuse }), (e: Error) => /could not reach your reMarkable cloud/.test(e.message) && !e.message.includes('DEVICE-TOKEN-SECRET'))
})
