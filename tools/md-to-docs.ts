#!/usr/bin/env node
/**
 * Turns markdown into Google Docs API requests that fill a blank Doc: headings, paragraphs,
 * bullets, bold, italic, code and links. For starting a Doc from markdown without importing a file
 * (an imported Doc can't be opened by Apps Script, so the freehand script couldn't send it).
 *
 *   node tools/md-to-docs.ts <file.md>   prints {"requests": [...]} for documents.batchUpdate
 *
 * Apply the requests to a Doc that is still blank, in one batch: the text goes in at index 1, then
 * every style is set by range. The first "# " heading becomes the Doc's title style, "## " a
 * Heading 1, "### " a Heading 2. Images aren't inserted (the Docs API needs a public address for
 * them): each one leaves a {{image:<alt>}} line for google-doc-images' place-images.
 */
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { marked, type Token, type Tokens } from 'marked'

interface Run { start: number; end: number; bold?: boolean; italic?: boolean; code?: boolean; link?: string }
interface Para { text: string; style: string; bullet?: boolean; quote?: boolean; runs: Run[] }

/** Flattens inline tokens into text plus styled runs (offsets within the paragraph). */
function inline(tokens: Token[] | undefined, base: { bold?: boolean; italic?: boolean; link?: string } = {}): { text: string; runs: Run[] } {
  let text = ''
  const runs: Run[] = []
  for (const t of tokens || []) {
    const push = (s: string, extra: Partial<Run> = {}) => {
      const start = text.length
      text += s
      const r: Run = { start, end: text.length, ...base, ...extra }
      if (s && (r.bold || r.italic || r.code || r.link)) runs.push(r)
    }
    const nest = (inner: Token[] | undefined, style: { bold?: boolean; italic?: boolean; link?: string }) => {
      const sub = inline(inner, { ...base, ...style })
      const offset = text.length
      text += sub.text
      for (const r of sub.runs) runs.push({ ...r, start: r.start + offset, end: r.end + offset })
    }
    switch (t.type) {
      case 'strong': nest((t as Tokens.Strong).tokens, { bold: true }); break
      case 'em': nest((t as Tokens.Em).tokens, { italic: true }); break
      case 'link': nest((t as Tokens.Link).tokens, { link: (t as Tokens.Link).href }); break
      case 'codespan': push((t as Tokens.Codespan).text, { code: true }); break
      case 'br': push('\u000b'); break // a line break inside the paragraph
      case 'image': push(`{{image:${(t as Tokens.Image).text || 'image'}}}`); break
      case 'text': (t as Tokens.Text).tokens ? nest((t as Tokens.Text).tokens, {}) : push(unescape((t as Tokens.Text).text)); break
      case 'escape': push((t as Tokens.Escape).text); break
      default: push('raw' in t ? unescape(String(t.raw)) : '')
    }
  }
  return { text, runs }
}

function unescape(s: string): string {
  return s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
}

export function paragraphs(md: string): Para[] {
  const out: Para[] = []
  let titled = false
  const walk = (tokens: Token[], quote = false) => {
    for (const t of tokens) {
      if (t.type === 'heading') {
        const h = t as Tokens.Heading
        const style = h.depth === 1 && !titled ? 'TITLE' : `HEADING_${Math.min(Math.max(h.depth - 1, 1), 6)}`
        if (h.depth === 1) titled = true
        out.push({ ...inline(h.tokens), style })
      } else if (t.type === 'paragraph') {
        out.push({ ...inline((t as Tokens.Paragraph).tokens), style: 'NORMAL_TEXT', quote })
      } else if (t.type === 'list') {
        for (const item of (t as Tokens.List).items) {
          const first = item.tokens.find((x) => x.type === 'text' || x.type === 'paragraph') as Tokens.Text | Tokens.Paragraph | undefined
          out.push({ ...inline(first?.tokens), style: 'NORMAL_TEXT', bullet: true, quote })
        }
      } else if (t.type === 'blockquote') {
        walk((t as Tokens.Blockquote).tokens, true)
      } else if (t.type === 'code') {
        out.push({ text: (t as Tokens.Code).text.replace(/\n/g, '\u000b'), style: 'NORMAL_TEXT', runs: [{ start: 0, end: (t as Tokens.Code).text.length, code: true }] })
      }
    }
  }
  walk(marked.lexer(md.replace(/^---\n[\s\S]*?\n---\n/, '')))
  return out.filter((p) => p.text.length > 0)
}

/** The batchUpdate requests that fill a blank Doc with these paragraphs. */
export function requests(paras: Para[]): object[] {
  const text = paras.map((p) => p.text).join('\n')
  const reqs: object[] = [{ insertText: { location: { index: 1 }, text } }]
  let at = 1
  let bulletStart: number | null = null
  const closeBullets = (end: number) => {
    if (bulletStart !== null) reqs.push({ createParagraphBullets: { range: { startIndex: bulletStart, endIndex: end }, bulletPreset: 'BULLET_DISC_CIRCLE_SQUARE' } })
    bulletStart = null
  }
  for (const p of paras) {
    const start = at, end = at + p.text.length
    reqs.push({ updateParagraphStyle: { range: { startIndex: start, endIndex: end + 1 }, paragraphStyle: { namedStyleType: p.style }, fields: 'namedStyleType' } })
    // A new Doc has no space between paragraphs; give body text some, so pages aren't cramped.
    if (p.style === 'NORMAL_TEXT' && !p.bullet) reqs.push({ updateParagraphStyle: { range: { startIndex: start, endIndex: end + 1 }, paragraphStyle: { spaceBelow: { magnitude: 8, unit: 'PT' } }, fields: 'spaceBelow' } })
    if (p.quote) reqs.push({ updateParagraphStyle: { range: { startIndex: start, endIndex: end + 1 }, paragraphStyle: { indentStart: { magnitude: 28, unit: 'PT' }, indentFirstLine: { magnitude: 28, unit: 'PT' } }, fields: 'indentStart,indentFirstLine' } })
    if (p.bullet) { if (bulletStart === null) bulletStart = start } else closeBullets(start)
    for (const r of p.runs) {
      const range = { startIndex: start + r.start, endIndex: start + r.end }
      const style: Record<string, unknown> = {}
      const fields: string[] = []
      if (r.bold) { style.bold = true; fields.push('bold') }
      if (r.italic) { style.italic = true; fields.push('italic') }
      if (r.code) { style.weightedFontFamily = { fontFamily: 'Roboto Mono', weight: 400 }; fields.push('weightedFontFamily') }
      if (r.link) { style.link = { url: r.link }; fields.push('link') }
      if (fields.length) reqs.push({ updateTextStyle: { range, textStyle: style, fields: fields.join(',') } })
    }
    at = end + 1 // the newline
  }
  closeBullets(at)
  return reqs
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const file = process.argv[2]
  if (!file) { console.error('usage: node tools/md-to-docs.ts <file.md>'); process.exit(2) }
  console.log(JSON.stringify({ requests: requests(paragraphs(readFileSync(file, 'utf8'))) }))
}
