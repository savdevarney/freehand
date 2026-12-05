import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PDFDocument, PDFHexString, PDFName, PDFOperator, PDFOperatorNames, PDFString, StandardFonts, degrees } from 'pdf-lib'
import { openPdf, spanTexts } from './pdf.ts'

/** A two-page PDF: a page of text in two sizes, and an empty page turned on its side. */
async function sample(): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const page = doc.addPage([400, 300])
  page.drawText('Hello brave world', { x: 50, y: 200, size: 20, font })
  page.drawText('Second line, here.', { x: 50, y: 170, size: 20, font })
  page.drawText('small print', { x: 50, y: 100, size: 8, font })
  doc.addPage([400, 300]).setRotation(degrees(90))
  return doc.save()
}

const near = (actual: number, expected: number, within: number, what: string): void => assert.ok(Math.abs(actual - expected) <= within, `${what}: ${actual} is not within ${within} of ${expected}`)

test('a page\'s words, the line each is on, and its text line by line', async () => {
  const pdf = await openPdf(await sample())
  try {
    assert.equal(pdf.pages, 2)
    const page = await pdf.page(1)
    assert.deepEqual([page.width, page.height], [400, 300])
    assert.deepEqual(page.words.map((w) => w.text), ['Hello', 'brave', 'world', 'Second', 'line,', 'here.', 'small', 'print'])
    const lines = page.words.map((w) => w.line)
    assert.deepEqual(lines.map((l) => lines.indexOf(l)), [0, 0, 0, 3, 3, 3, 6, 6])
    assert.equal(page.text.trim(), 'Hello brave world\nSecond line, here.\nsmall print')
  } finally { await pdf.close() }
})

test('a word\'s box is in points from the top left: it starts where the word was drawn and sits on its baseline', async () => {
  const pdf = await openPdf(await sample())
  try {
    const [hello, , world] = (await pdf.page(1)).words
    // Helvetica at 20 points: "Hello" is 45.56 wide; the baseline is 200 up from the bottom of a 300-point page
    near(hello.box[0], 50, 0.1, 'left')
    near(hello.box[2], 95.56, 0.1, 'right')
    assert.ok(hello.box[1] < 100 - 14 && hello.box[1] > 100 - 24, `the top is a capital's height or so above the baseline (${hello.box[1]})`)
    assert.ok(hello.box[3] > 100 + 3 && hello.box[3] < 100 + 8, `the bottom is a descender below it (${hello.box[3]})`)
    assert.deepEqual([world.box[1], world.box[3]], [hello.box[1], hello.box[3]], 'words in one font on one line share a top and a bottom')
    const small = (await pdf.page(1)).words[6]
    near(small.box[3] - small.box[1], (hello.box[3] - hello.box[1]) * 8 / 20, 0.01, 'a smaller font has a smaller box')
  } finally { await pdf.close() }
})

test('a page is drawn in grey at the size asked for: dark where its words are, white elsewhere', async () => {
  const pdf = await openPdf(await sample())
  try {
    const page = await pdf.page(1)
    const picture = await page.render(2, 800, 600)
    assert.deepEqual([picture.width, picture.height, picture.data.length], [800, 600, 480000])
    const darkest = ([x0, y0, x1, y1]: number[]): number => {
      let low = 255
      for (let y = Math.floor(y0 * 2); y < y1 * 2; y++) for (let x = Math.floor(x0 * 2); x < x1 * 2; x++) low = Math.min(low, picture.data[y * 800 + x])
      return low
    }
    for (const word of page.words) assert.ok(darkest(word.box) < 60, `${word.text} is drawn inside its box`)
    assert.equal(darkest([0, 0, 400, 70]), 255, 'nothing above the first line')
    assert.equal(darkest([0, 210, 400, 300]), 255, 'nothing below the last')
    assert.equal(darkest([0, 0, 45, 300]), 255, 'nothing in the margin')
  } finally { await pdf.close() }
})

test('a page turned on its side has the size it is shown at, and no words', async () => {
  const pdf = await openPdf(await sample())
  try {
    const page = await pdf.page(2)
    assert.deepEqual([page.width, page.height, page.words, page.text.trim()], [300, 400, [], ''])
    assert.ok((await page.render(1, 300, 400)).data.every((v) => v === 255))
  } finally { await pdf.close() }
})

test('a file that is not a PDF says so', async () => {
  await assert.rejects(openPdf(Buffer.from('this is not a PDF')))
})

test('a letter the PDF says stands for other text is read as that text', async () => {
  // What a browser writes for "2026-11" when the font swaps in its own hyphen between digits, and for a ligature:
  // the shape drawn is some other character, and a marked span around it says what it stands for.
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const page = doc.addPage([400, 300])
  const draw = (text: string, x: number): number => { page.drawText(text, { x, y: 200, size: 20, font }); return x + font.widthOfTextAtSize(text, 20) }
  const span = (properties: unknown, text: string, x: number): number => {
    page.pushOperators(PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [PDFName.of('Span'), properties as never]))
    const end = draw(text, x)
    page.pushOperators(PDFOperator.of(PDFOperatorNames.EndMarkedContent))
    return end
  }
  let x = draw('2026', 50)
  x = span(doc.context.obj({ ActualText: PDFString.of('-') }), '~', x) // written in the commands, as plain text
  x = draw('11', x)
  x = draw('of', x + 12)
  page.node.Resources()?.set(PDFName.of('Properties'), doc.context.obj({ MC7: { ActualText: PDFHexString.fromText('fié') } }))
  x = span(PDFName.of('MC7'), '#', x) // named, and looked up in the page's resources, as UTF-16
  draw('ce', x)
  page.pushOperators(PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [PDFName.of('P'), doc.context.obj({ MCID: 0 }) as never]))
  page.drawText('plain', { x: 50, y: 150, size: 20, font })
  page.pushOperators(PDFOperator.of(PDFOperatorNames.EndMarkedContent))

  const pdf = await openPdf(await doc.save())
  try {
    const read = await pdf.page(1)
    assert.deepEqual(read.words.map((w) => w.text), ['2026-11', 'offiéce', 'plain'])
    assert.equal(read.text.trim(), '2026-11 offiéce\nplain')
    near(read.words[0].box[2], 50 + font.widthOfTextAtSize('2026~11', 20), 0.1, 'the word still covers the shape that was drawn')
  } finally { await pdf.close() }
})

test('the text marked stretches stand for is found in a page\'s commands, whatever else is in them', () => {
  const named = (name: string): string | undefined => ({ MC0: 'named' })[name]
  const commands = [
    'BT /F1 12 Tf (a string with BDC and \\) a bracket in it) Tj',
    '/Span<</ActualText (-) >> BDC <C6> Tj EMC',
    '/Span <</Lang (en) /ActualText <FEFF00E9002D>>> BDC [(x) -20 (y)] TJ EMC % a comment with BDC in it',
    '/P <</MCID 3>> BDC (p) Tj EMC',
    '/Span /MC0 BDC (q) Tj EMC /Span /MC9 BDC EMC',
    'BI /W 2 /H 2 ID \x00 BDC \xff EI',
    '/Span <</ActualText (a\\(b\\)\\053\\n)>> BDC (z) Tj EMC ET',
  ].join('\n')
  assert.deepEqual(spanTexts(commands, named), ['-', '\u00e9-', undefined, 'named', undefined, 'a(b)+\n'])
  assert.deepEqual(spanTexts('', named), [])
})
