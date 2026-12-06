import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  PAGE_OPTIONS, PAGE_WORDS, PRESETS, buildRecord, checkPage, cleanMarkdown, countPdfPages, docId, fileTitle, folderPath, footerLabel, formatTag, newestRecordLike, nextRound,
  pageLayout, pageWords, parseRecordName, parseTag, pdfName, readPage, recordName, resolvePage, snapshot, textWidthPt, withTag,
} from './core.ts'

test('a proof is a new file every round; a copy keeps its title', () => {
  assert.equal(pdfName('freehand', 'proof', 2, '2026-11-30'), 'freehand - proof 2.pdf')
  assert.equal(pdfName('freehand', 'copy', 3, '2026-11-30'), 'freehand.pdf')
  assert.equal(recordName('freehand', 'copy', 3, '2026-11-30'), 'freehand (copy 3, 2026-11-30)')
})

test("a Google Doc's ID is read from its link, or taken as it is", () => {
  const id = '1aBcD-efGhIjKlMnOpQrStUvWxYz_0123456789'
  assert.equal(docId(`https://docs.google.com/document/d/${id}/edit?tab=t.0#heading=h.abc`), id)
  assert.equal(docId(`https://docs.google.com/document/u/1/d/${id}/edit`), id)
  assert.equal(docId(id), id)
  assert.equal(docId('https://example.com/a-page'), null)
  assert.equal(docId('notes.md'), null)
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

const page = (...layers: (string | undefined)[]) => resolvePage(layers.map((words) => readPage(words, { recipe: 'article huge', mine: 'recipe left' })))

test('a page is a preset and the words that change it', () => {
  assert.deepEqual(page(), { margin: true, room: false, size: 'medium', spacing: 'normal', hand: 'right' })
  assert.deepEqual(page('article'), { margin: false, room: false, size: 'large', spacing: 'normal', hand: 'right' })
  assert.deepEqual(page('Study, Large left-handed'), { margin: true, room: false, size: 'large', spacing: 'normal', hand: 'left' })
  assert.deepEqual(page('large study'), page('study large'), 'the order of words in one choice does not matter')
  assert.deepEqual(page('article no-room margin open'), { margin: true, room: false, size: 'large', spacing: 'open', hand: 'right' })
  assert.throws(() => readPage('sudy'), /no "sudy"\. Use study, article, edit, worksheet, reference, and any of margin, no-margin/)
  assert.throws(() => readPage('constructor'), /no "constructor"/)
})

test('every word that sets an option is listed with its option, for the docs and the settings check', () => {
  assert.deepEqual([...Object.keys(PRESETS), ...PAGE_OPTIONS.flatMap((o) => o.words)], PAGE_WORDS)
})

test('page choices are layered: the nearest preset wins, and what anyone set on top stays', () => {
  assert.deepEqual(page('study huge left', 'article'), { ...page('article'), size: 'huge', hand: 'left' })
  assert.deepEqual(page('huge left', undefined, 'article medium'), { ...page('article'), size: 'medium', hand: 'left' })
  assert.deepEqual(page('edit', 'worksheet', undefined), page('worksheet'))
})

test("a person's own presets stand for their words, and may build on each other", () => {
  assert.deepEqual(page('recipe'), page('article huge'))
  assert.deepEqual(page('mine'), page('article huge left'))
  assert.deepEqual(page('left', 'recipe medium'), page('article medium left'))
  assert.throws(() => readPage('loop', { loop: 'loop' }), /no "loop"/)
})

test('a page reads back as its shortest words', () => {
  for (const name of Object.keys(PRESETS)) assert.equal(pageWords(page(name)), name)
  assert.equal(pageWords(page('article huge left')), 'article huge left')
  assert.equal(pageWords(page('study no-margin')), 'article medium')
  assert.equal(pageWords(page('worksheet margin double')), 'edit room', 'the nearest preset, whichever was named')
  assert.equal(pageWords(page('worksheet large')), 'worksheet large', 'where the writing goes counts for more than size')
})

test('a proof needs somewhere to write', () => {
  for (const ok of ['study', 'edit', 'worksheet', 'article margin', 'reference double']) checkPage('proof', page(ok))
  assert.throws(() => checkPage('proof', page('article')), /somewhere to write/)
  assert.throws(() => checkPage('proof', page('reference')), /somewhere to write/)
  checkPage('copy', page('article'))
})

test('the layout: the notes margin follows the hand, and size scales the whole page', () => {
  assert.deepEqual(pageLayout(page()), { width: 6, height: 8, margin: { top: 0.5, bottom: 0.65, right: 1.4, left: 0.5 }, fontPt: 11.5, lineHeight: 1.7, docLineSpacing: 1.5, room: 0 })
  assert.deepEqual(pageLayout(page('left')).margin, { top: 0.5, bottom: 0.65, right: 0.5, left: 1.4 })
  assert.deepEqual(pageLayout(page('article medium')).margin, { top: 0.5, bottom: 0.65, right: 0.5, left: 0.5 })
  const huge = pageLayout(page('study huge'))
  assert.equal(huge.width, 4.444)
  assert.equal(Math.round((huge.margin.right / huge.width) * 1000), Math.round((1.4 / 6) * 1000), 'the margin is the same share of the screen')
  assert.equal(pageLayout(page('edit')).docLineSpacing, 2.5)
  assert.equal(pageLayout(page('worksheet')).room, 1.75)
  assert.equal(Math.round(textWidthPt(pageLayout(page('article medium')))), 360)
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
  const c = buildRecord({ ...r, page: undefined, title: 'freehand', mode: 'copy', round: 1, date: '2026-11-30', sentAt: 'x', version: 'v', pages: 3, images: [], sha256: null, madeBy: 'freehand-render' })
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
  assert.deepEqual(parseTag('freehand: copy, folder: articles, page: Article large, updated 2026-11-30'),
    { mode: 'copy', requested: false, folder: 'articles', page: 'Article large', updated: '2026-11-30' })
  assert.deepEqual(parseTag("freehand: proof, error: can't open it, it began as an import"),
    { mode: 'proof', requested: true, error: "can't open it, it began as an import" })
  assert.equal(parseTag('freehand: send it'), null)
  assert.equal(parseTag('no tag here'), null)
  assert.equal(parseTag(null), null)
})

test('the tag round-trips and replaces only its own line', () => {
  for (const line of ['freehand: proof', 'freehand: proof 2 sent 2026-11-30', 'freehand: copy, folder: study/papers, updated 2026-11-30', 'freehand: copy, folder: articles, page: article large, updated 2026-11-30', 'freehand: proof, page: edit', 'freehand: proof, error: x, y']) {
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

test('a title becomes one file name in its folder, whatever the title holds', () => {
  assert.equal(fileTitle('TCP/IP notes'), 'TCP-IP notes')
  assert.equal(fileTitle('../../../../tmp/owned'), '-..-..-..-tmp-owned')
  assert.equal(fileTitle('a\\b\tc\nd'), 'a-b-c-d')
  assert.equal(fileTitle('  ...hidden  '), 'hidden')
  assert.equal(fileTitle('//'), '-')
  assert.equal(fileTitle('...'), 'Untitled')
  assert.equal(fileTitle('x'.repeat(300)).length, 120)
  for (const title of ['TCP/IP notes', '../../etc/passwd', 'a\\b', '.env']) {
    for (const name of [pdfName(title, 'proof', 1), pdfName(title, 'copy', 1), recordName(title, 'proof', 1, '2026-12-06')]) {
      assert.ok(!/[\\/]/.test(name) && !name.startsWith('.'), name)
    }
  }
  assert.equal(pdfName('Either/Or', 'proof', 2), 'Either-Or - proof 2.pdf')
})

test('rounds of a title with a slash in it are still counted together', () => {
  const sent = [recordName('Either/Or', 'proof', 1, '2026-12-01'), 'Either/Or (proof 2, 2026-12-02)']
  assert.equal(nextRound('Either/Or', 'proof', sent), 3)
})

test('the newest record of a title and mode: the highest round, then the latest date', () => {
  const names = ['A (copy 1, 2026-12-01)', 'A (copy 2, 2026-12-03)', 'A (copy 2, 2026-12-05)', 'A (proof 7, 2026-12-06)', 'AB (copy 9, 2026-12-06)', 'notes']
  assert.equal(newestRecordLike('A (copy 3, 2026-12-07)', names), 'A (copy 2, 2026-12-05)')
  assert.equal(newestRecordLike('A (proof 8, 2026-12-07)', names), 'A (proof 7, 2026-12-06)')
  assert.equal(newestRecordLike('B (copy 1, 2026-12-07)', names), null)
  assert.equal(newestRecordLike('not a record name', names), null)
})
