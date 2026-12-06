import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { localFolders, placeBatches, stamp } from './place.ts'
import type { PaperEntry } from '../src/place.ts'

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
  const out = batch([entry('001.pdf', 'copy', 'copies', [], 'Reading.pdf')], { '001.pdf': '%PDF new', '001.json': '{}', '001.md': '' })
  const [{ placed }] = placeBatches(out, localFolders(top), () => {})
  assert.equal(readFileSync(join(study, 'Reading.pdf'), 'utf8'), '%PDF new')
  assert.equal(readFileSync(join(study, 'Reading.pdf.mark'), 'utf8'), 'ink')
  assert.match(String(placed.kept), /^kept\/Reading\/\d{4}-\d\d-\d\dT\d{4}$/)
  const kept = join(top, 'freehand', String(placed.kept))
  assert.deepEqual(readdirSync(kept).sort(), ['Reading.pdf', 'Reading.pdf.mark'])
  assert.equal(readFileSync(join(kept, 'Reading.pdf'), 'utf8'), '%PDF old')
})

test('a copy without marks is simply rewritten, and nothing is kept', () => {
  const top = drive()
  writeFileSync(join(top, 'Supernote/Document/study/Plain.pdf'), '%PDF old')
  const out = batch([entry('001.pdf', 'copy', 'copies', [], 'Plain.pdf')], { '001.pdf': '%PDF new', '001.json': '{}', '001.md': '' })
  assert.equal(placeBatches(out, localFolders(top), () => {})[0].placed.kept, false)
  assert.ok(!existsSync(join(top, 'freehand/kept')))
})

test('unsafe names and folders are refused, as in the script', () => {
  const top = drive()
  assert.throws(() => placeBatches(batch([entry('001.pdf', 'copy', 'copies', ['..'], 'x.pdf')], { '001.pdf': '' }), localFolders(top), () => {}), /not a folder path/)
  assert.throws(() => placeBatches(batch([entry('001.pdf', 'copy', 'copies', [], 'x.txt')], { '001.pdf': '' }), localFolders(top), () => {}), /not a PDF name/)
})

test('the kept folder is stamped in the person\'s time zone', () => {
  assert.equal(stamp('America/Los_Angeles', new Date('2026-12-04T20:05:00Z')), '2026-12-04T1205')
  assert.equal(stamp('UTC', new Date('2026-12-04T20:05:00Z')), '2026-12-04T2005')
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
