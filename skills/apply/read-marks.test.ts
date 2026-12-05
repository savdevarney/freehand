import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { encodeRle, sampleFile } from '../../src/devices/supernote/fixtures/sample.ts'
import { openPdf } from '../../src/ink/pdf.ts'
import { decodePng, gray, type Gray } from '../../src/ink/raster.ts'
import { options, readMarks } from './read-marks.ts'

const [WIDTH, HEIGHT] = [1404, 1872] // a Supernote's screen, and a PDF page a quarter of it in points: 4 pixels to a point

function fill(picture: Gray, [x0, y0, x1, y1]: number[]): void {
  for (let y = Math.round(y0); y < Math.round(y1); y++) picture.data.fill(0, y * WIDTH + Math.round(x0), y * WIDTH + Math.round(x1))
}

/** A three-page proof and the marks made on it: an underline and a highlight on page 2, ink on page 3, nothing on page 1. */
async function proof(): Promise<{ pdf: string; out: string }> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  doc.addPage([351, 468]).drawText('The first page', { x: 40, y: 400, size: 12, font })
  doc.addPage([351, 468]).drawText('Keep this sentence here', { x: 40, y: 400, size: 12, font })
  doc.addPage([351, 468]).drawText('Done', { x: 40, y: 400, size: 12, font })
  const bytes = await doc.save()

  const read = await openPdf(Uint8Array.from(bytes))
  const [, this_, sentence] = (await read.page(2)).words
  await read.close()
  const ink = gray(WIDTH, HEIGHT)
  fill(ink, [this_.box[0] * 4, this_.box[3] * 4 + 3, this_.box[2] * 4, this_.box[3] * 4 + 7]) // a pen line just under "this"
  fill(ink, [sentence.box[0] * 4, sentence.box[1] * 4, sentence.box[2] * 4, sentence.box[3] * 4]) // a thick band over "sentence"
  const tick = gray(WIDTH, HEIGHT)
  fill(tick, [200, 900, 240, 904])
  const page = (picture: Gray, recognition?: { label: string; y: number }[]) => ({ layers: [{ name: 'MAINLAYER', type: 'MARK', content: encodeRle(picture) }], recognition })

  const root = mkdtempSync(join(tmpdir(), 'freehand-marks-test-'))
  const pdf = join(root, 'Proof 1.pdf')
  writeFileSync(pdf, bytes)
  writeFileSync(`${pdf}.mark`, sampleFile({ pdfPages: [1, 2, 3], pages: [page(gray(WIDTH, HEIGHT)), page(ink, [{ label: 'tighten', y: 20 }]), page(tick)] }))
  return { pdf, out: join(root, 'out') }
}

test('marked pages come back as pictures, with the words that were underlined or highlighted', async () => {
  const { pdf, out } = await proof()
  const result = await readMarks({ pdf, out, donePage: 3 })
  assert.deepEqual(result, {
    pdf: 'Proof 1.pdf',
    pages: [
      { page: 2, picture: join(out, 'page-2.png'), page_text: 'Keep this sentence here', marked: [{ kind: 'underline', text: 'this' }, { kind: 'highlight', text: 'sentence' }], handwriting: 'tighten' },
      { page: 3, picture: join(out, 'page-3.png'), page_text: 'Done', marked: [], handwriting: '' },
    ],
    done_page: 3, done_page_marked: true,
  })
  assert.deepEqual(readdirSync(out), ['page-2.png', 'page-3.png'], 'a page with no ink on it is left out')

  const picture = decodePng(readFileSync(join(out, 'page-3.png')))
  const colour = (x: number, y: number): number[] => [...picture.data.subarray((y * WIDTH + x) * 4, (y * WIDTH + x) * 4 + 3)]
  assert.deepEqual([picture.width, picture.height], [WIDTH, HEIGHT])
  assert.deepEqual([colour(220, 902), colour(700, 1500)], [[214, 0, 0], [255, 255, 255]], 'the pen is red, on the page as the screen showed it')
})

test('the Done page is reported only when asked, and unmarked when it has no ink', async () => {
  const { pdf, out } = await proof()
  const first = await readMarks({ pdf, out, donePage: 1 })
  assert.deepEqual([first.done_page, first.done_page_marked], [1, false])
  assert.ok(!('done_page' in await readMarks({ pdf, out })))
})

test('no marks file, or one that is not the device\'s, says so', async () => {
  const { pdf, out } = await proof()
  const other = join(mkdtempSync(join(tmpdir(), 'freehand-marks-test-')), 'Unmarked.pdf')
  writeFileSync(other, readFileSync(pdf))
  await assert.rejects(readMarks({ pdf: other, out }), { message: `no marks: ${other}.mark not found (nothing marked yet, or not synced)` })
  writeFileSync(`${other}.mark`, 'x'.repeat(100))
  await assert.rejects(readMarks({ pdf: other, out }), /^Error: Unmarked\.pdf\.mark: .*not a Supernote/)
  await assert.rejects(readMarks({ pdf: other, out, mark: join(out, 'elsewhere.mark') }), /elsewhere\.mark not found/)
})

test('the command\'s arguments, in any order, and what is said when they are wrong', () => {
  assert.deepEqual(options(['a.pdf', '--out', 'dir']), { pdf: 'a.pdf', mark: undefined, donePage: undefined, out: 'dir' })
  assert.deepEqual(options(['--done-page', '12', '--out=dir', 'a.pdf', '--mark', 'b.mark']), { pdf: 'a.pdf', mark: 'b.mark', donePage: 12, out: 'dir' })
  assert.equal(options(['--out', 'dir']), 'the following arguments are required: pdf')
  assert.equal(options([]), 'the following arguments are required: pdf, --out')
  assert.equal(options(['a.pdf']), 'the following arguments are required: --out')
  assert.equal(options(['a.pdf', 'b.pdf', '--out', 'dir']), 'unrecognized arguments: b.pdf')
  assert.equal(options(['a.pdf', '--out', 'dir', '--verbose']), 'unrecognized arguments: --verbose')
  assert.equal(options(['a.pdf', '--out']), 'argument --out: expected one argument')
  assert.equal(options(['a.pdf', '--out', 'dir', '--done-page', 'last']), "argument --done-page: invalid int value: 'last'")
})
