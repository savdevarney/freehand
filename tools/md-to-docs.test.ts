import { test } from 'node:test'
import assert from 'node:assert/strict'
import { paragraphs, requests } from './md-to-docs.ts'

test('markdown becomes text plus styles by range, ready for a blank Doc', () => {
  const md = '# Title\n\n*Sub*\n\n## Part\n\nSome **bold** and a [link](https://x.io).\n\n- one\n- `two`\n\nAfter.\n'
  const p = paragraphs(md)
  assert.deepEqual(p.map((x) => [x.text, x.style, !!x.bullet]), [
    ['Title', 'TITLE', false], ['Sub', 'NORMAL_TEXT', false], ['Part', 'HEADING_1', false],
    ['Some bold and a link.', 'NORMAL_TEXT', false], ['one', 'NORMAL_TEXT', true], ['two', 'NORMAL_TEXT', true], ['After.', 'NORMAL_TEXT', false]])
  const r = requests(p) as Record<string, any>[]
  const text = r[0].insertText.text as string
  assert.equal(text, 'Title\nSub\nPart\nSome bold and a link.\none\ntwo\nAfter.')
  const at = (s: string) => 1 + text.indexOf(s)
  const bold = r.find((x) => x.updateTextStyle?.textStyle.bold)!.updateTextStyle.range
  assert.deepEqual(bold, { startIndex: at('bold'), endIndex: at('bold') + 4 })
  const link = r.find((x) => x.updateTextStyle?.textStyle.link)!.updateTextStyle
  assert.deepEqual(link.range, { startIndex: at('link'), endIndex: at('link') + 4 })
  assert.equal(link.textStyle.link.url, 'https://x.io')
  const bullets = r.filter((x) => x.createParagraphBullets)
  assert.equal(bullets.length, 1)
  assert.deepEqual(bullets[0].createParagraphBullets.range, { startIndex: at('one'), endIndex: at('After.') })
  assert.equal(r.find((x) => x.updateTextStyle?.textStyle.italic)!.updateTextStyle.range.startIndex, at('Sub'))
})
