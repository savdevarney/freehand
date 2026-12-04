import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildRecord, cleanMarkdown, countPdfPages, folderPath, footerLabel, formatTag, nextRound,
  parseRecordName, parseTag, pdfName, recordName, snapshot, textWidthPt, withTag,
} from './core.ts'

test('a proof is a new file every round; a copy keeps its title', () => {
  assert.equal(pdfName('freehand', 'proof', 2, '2026-11-30'), 'freehand - proof 2.pdf')
  assert.equal(pdfName('freehand', 'copy', 3, '2026-11-30'), 'freehand.pdf')
  assert.equal(recordName('freehand', 'copy', 3, '2026-11-30'), 'freehand (copy 3, 2026-11-30)')
})

test('record names read back into their parts', () => {
  assert.deepEqual(parseRecordName('my-app launch plan (proof 1, 2026-11-29)'),
    { title: 'my-app launch plan', mode: 'proof', round: 1, date: '2026-11-29' })
  assert.deepEqual(parseRecordName('a (b) (copy 12, 2026-01-02)'),
    { title: 'a (b)', mode: 'copy', round: 12, date: '2026-01-02' })
  assert.equal(parseRecordName('freehand'), null)
  assert.equal(parseRecordName('freehand (proof 1, 2026-11-29).applied'), null)
})

test('rounds count per title and mode', () => {
  const sent = ['freehand (proof 1, 2026-11-29)', 'freehand (proof 3, 2026-11-30)',
    'freehand (copy 1, 2026-11-30)', 'other (proof 7, 2026-11-30)', 'settings']
  assert.equal(nextRound('freehand', 'proof', sent), 4)
  assert.equal(nextRound('freehand', 'copy', sent), 2)
  assert.equal(nextRound('new piece', 'proof', sent), 1)
})

test('the footer names source, round, date and version', () => {
  assert.equal(footerLabel({ source: 'Google Doc: freehand', mode: 'proof', round: 2, date: '2026-11-30', version: 'rev AbC12dEf34' }),
    'Google Doc: freehand · proof 2 · 2026-11-30 · rev AbC12dEf34')
})

test('text width leaves the wide right margin', () => {
  assert.equal(Math.round(textWidthPt()), 295)
})

test("Google's markdown export is cleaned: frontmatter, bold headings", () => {
  assert.equal(cleanMarkdown('---\na: 1\n---\n# **Title**\n## **Part** \ntext **bold**\n'), '# Title\n## Part\ntext **bold**\n')
})

test('the snapshot tags images in order and drops image data', () => {
  const md = '# **T**\n\n**![][image1]**\n\nWords.\n\n![alt text][image2]\n\n![x](rel/pic.png)\n\n' +
    '[image1]: <data:image/png;base64,AAAA>\n\n[image2]: <data:image/png;base64,BBBB>\n'
  assert.equal(snapshot(md, ['four-steps', null]),
    '# T\n\n{{image:four-steps}}\n\nWords.\n\n{{image:2}}\n\n{{image:3}}\n')
})

test('a record points at its PDF and snapshot; the Done page is the last page of a proof', () => {
  const r = buildRecord({
    title: 'freehand', mode: 'proof', round: 2, date: '2026-11-30', sentAt: '2026-11-30T10:00:00Z',
    source: { label: 'Google Doc: freehand', kind: 'google-doc', id: 'D', revision: 'R' },
    version: 'rev R', pages: 16, images: ['a'], sha256: 'h', madeBy: 'freehand-script', pdfId: 'P',
  })
  assert.equal(r.name, 'freehand (proof 2, 2026-11-30)')
  assert.equal(r.pdf, 'freehand - proof 2.pdf')
  assert.equal(r.snapshot, 'freehand (proof 2, 2026-11-30).md')
  assert.equal(r.done_page, 16)
  assert.equal(r.pdf_id, 'P')
  const c = buildRecord({ ...r, title: 'freehand', mode: 'copy', round: 1, date: '2026-11-30', sentAt: 'x', version: 'v', pages: 3, images: [], sha256: null, madeBy: 'freehand-render' })
  assert.equal(c.pdf, 'freehand.pdf')
  assert.equal(c.done_page, null)
  assert.equal(c.images, null)
})

test('pages are counted from the PDF', () => {
  assert.equal(countPdfPages('<< /Type /Pages /Count 2 >> << /Type /Page >> << /Type/Page /X 1 >>'), 2)
  assert.equal(countPdfPages('nothing'), null)
})

test('the tag: requests, what was sent, folders, errors', () => {
  assert.deepEqual(parseTag('freehand: proof'), { mode: 'proof', requested: true })
  assert.deepEqual(parseTag('My notes\nFreehand:  Proof 2 sent 2026-11-30'), { mode: 'proof', requested: false, round: 2, sent: '2026-11-30' })
  assert.deepEqual(parseTag('freehand: copy, folder: /study/papers/, updated 2026-11-30'),
    { mode: 'copy', requested: false, folder: 'study/papers', updated: '2026-11-30' })
  assert.deepEqual(parseTag("freehand: proof, error: can't open it, it began as an import"),
    { mode: 'proof', requested: true, error: "can't open it, it began as an import" })
  assert.equal(parseTag('freehand: send it'), null)
  assert.equal(parseTag('no tag here'), null)
  assert.equal(parseTag(null), null)
})

test('the tag round-trips and replaces only its own line', () => {
  for (const line of ['freehand: proof', 'freehand: proof 2 sent 2026-11-30', 'freehand: copy, folder: study/papers, updated 2026-11-30', 'freehand: proof, error: x, y']) {
    const t = parseTag(line)
    assert.ok(t)
    assert.equal(formatTag(t), line)
  }
  assert.equal(withTag('About this doc\nfreehand: proof\nmore', { mode: 'proof', requested: false, round: 1, sent: '2026-11-30' }),
    'About this doc\nfreehand: proof 1 sent 2026-11-30\nmore')
  assert.equal(withTag('', { mode: 'copy', requested: false }), 'freehand: copy')
  assert.equal(withTag('About', { mode: 'copy', requested: false }), 'About\nfreehand: copy')
})

test('folder paths split cleanly', () => {
  assert.deepEqual(folderPath(' study / papers '), ['study', 'papers'])
  assert.deepEqual(folderPath(undefined), [])
})
