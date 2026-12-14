/**
 * Adds pages to a notebook the device wrote: at the end, or just after a page.
 *
 * Experimental, like write.ts, and more careful, because the notebook is someone's own. Nothing
 * the device wrote is changed or moved. A notebook ends with its footer, the list of where
 * everything is; the new pages' blocks are written where that list was, and a new list after them.
 * So every page, layer, heading and keyword the device wrote is the same bytes at the same
 * address, and the only thing rewritten is the list.
 *
 * A page added in the middle moves the pages after it up by one. The device files a heading, a
 * keyword and a link under its page's number, so those are filed under the new number, the way
 * supernotelib 0.7.3's `merge` does it (github.com/jya-dev/supernote-tool, Apache-2.0): the number
 * in the footer's key, and for a keyword the number in its record too, which is written again
 * beside the old one. A link's target is a page's id, not its number, so links still land where
 * they did. When the footer lists something this doesn't know, the pages go at the end instead,
 * where nothing has to be renumbered, and the result says so.
 *
 * A new page has the template of the page it follows (the first page's, when it goes first): the
 * notebook's dots or lines carry on. The template's picture is already in the file, so the new
 * page points at it, with a copy of that page's own background record.
 *
 * Before it returns, it reads the new file back and checks every page that was there against the
 * old file: the same record, the same layers, byte for byte. A difference is an error, and the
 * notebook is left as it was.
 */
import { one, parse, type Page, type SupernoteFile } from './format.ts'
import { Blocks, GREYS_FROM, block, ending, fits, letters, patternFrom, putPages, type Background, type NewPage } from './write.ts'

export interface AddOptions {
  /** The page the new ones go after, counting from 1; 0 puts them first. Left out: at the end. */
  after?: number
  now?: Date
  random?: () => string
}

export interface Added {
  /** The notebook with the pages in it. */
  file: Uint8Array
  /** The new pages' numbers, counting from 1. */
  pages: number[]
  /** Something the writer should know, in a sentence: the pages went somewhere other than asked. */
  note?: string
}

/** The new file failed its own check against the old one: a mistake here, not in what was asked. */
export class Wrong extends Error {}

const text = new TextDecoder('utf-8', { fatal: true })

/** The footer keys that carry a page's number, and where in the key its four digits start. */
const NUMBERED: [prefix: string, at: number][] = [['KEYWORD_', 8], ['TITLE_', 6], ['LINKO_', 6], ['LINKI_', 6]]
/** Every kind of footer key this knows. Anything else, and pages only go at the end. */
const KNOWN = /^(PAGE\d+|KEYWORD_\d+|TITLE_\d+|LINK[OI]_\d+|COVER_\d+|STYLE_.+|DIRTY|FILE_FEATURE)$/

/** Adds pages to a notebook, and returns the new file. The notebook given is not changed. */
export function addPages(notebook: Uint8Array, pages: NewPage[], options: AddOptions = {}): Added {
  if (!pages.length) throw new Error('give at least one page to add')
  if (Buffer.from(notebook.subarray(0, 4)).toString('latin1') !== 'note') throw new Error('not a Supernote notebook: pages can only be added to a .note file')
  const before = parse(notebook)
  if (String(before.version) < GREYS_FROM) throw new Error(`a notebook in an older format (${before.version}) than this can add to`)
  const pattern = patternFrom(notebook, 'notebook')
  fits(pages, pattern)

  // The footer has to be the last thing in the file, with at most the word `tail` after it: then
  // everything before it can stay exactly as it is.
  const view = new DataView(notebook.buffer, notebook.byteOffset, notebook.byteLength)
  const footerAt = view.getUint32(notebook.length - 4, true)
  const footerEnd = footerAt + 4 + view.getUint32(footerAt, true)
  const word = Buffer.from(notebook.subarray(footerEnd, notebook.length - 4)).toString('latin1')
  const raw = text.decode(notebook.subarray(footerAt + 4, footerEnd))
  const footer = [...raw.matchAll(/<([^:<>]+):([^\n]*?)>/g)].map(([, key, value]): [string, string] => [key, value])
  if ((word !== '' && word !== 'tail') || footer.map(([k, v]) => `<${k}:${v}>`).join('') !== raw) {
    throw new Error('a notebook laid out in a way this doesn\'t know, so nothing was added: its list of pages is not at its end')
  }

  const old = footer.filter(([k]) => /^PAGE\d+$/.test(k)).map(([, v]) => Number(v))
  if (old.length !== before.pages.length) throw new Error('a notebook laid out in a way this doesn\'t know, so nothing was added: its pages are listed twice')
  if (old.length + pages.length > 9999) throw new Error('a notebook holds at most 9,999 pages')
  let after = options.after ?? old.length
  if (!Number.isInteger(after) || after < 0 || after > old.length) {
    throw new Error(`no page ${after} to add after: the notebook has ${old.length} ${old.length === 1 ? 'page' : 'pages'}`)
  }
  let note: string | undefined
  const unknown = footer.map(([k]) => k).filter((k) => !KNOWN.test(k))
  if (after < old.length && unknown.length) {
    note = `added at the end, not after page ${after}: the notebook lists something this doesn't know how to renumber (${[...new Set(unknown)].join(', ')})`
    after = old.length
  }

  // New blocks go where the footer was. The device's own bytes before it are kept as they are.
  const blocks = new Blocks(footerAt)
  const styles = new Map(footer.filter(([k]) => k.startsWith('STYLE_')).map(([k, v]): [string, number] => [k.slice(6), Number(v)]))
  const had = new Set(styles.keys())
  const beside = backgroundOf(notebook, before.pages[Math.max(after, 1) - 1])
  const added = putPages(blocks, pages.map((page) => ({ background: beside, ...page })), pattern, styles, options.now ?? new Date(), options.random ?? letters, after + 1)

  /** A numbered key for the page it is on now, and whether its page moved. */
  const moved = (key: string): { key: string; number: number } | undefined => {
    const [prefix, at] = NUMBERED.find(([p]) => key.startsWith(p)) ?? []
    if (prefix === undefined || at === undefined) return undefined
    const number = Number(key.slice(at, at + 4))
    if (!(number > after)) return undefined
    return { key: key.slice(0, at) + String(number + pages.length).padStart(4, '0') + key.slice(at + 4), number: number + pages.length }
  }
  /** A keyword's record says its page too: the record is written again with the new number. */
  const keywordAt = (address: number, number: number): number => {
    const length = view.getUint32(address, true)
    const record = text.decode(notebook.subarray(address + 4, address + 4 + length))
    if (!/<KEYWORDPAGE:\d+>/.test(record)) throw new Error('a keyword this can\'t renumber, so nothing was added')
    return blocks.add(Buffer.from(record.replace(/<KEYWORDPAGE:\d+>/, `<KEYWORDPAGE:${number}>`), 'utf8'))
  }

  const order = [...old.slice(0, after), ...added, ...old.slice(after)]
  const list: [string, string | number][] = []
  let listed = false
  for (const [key, value] of footer) {
    if (/^PAGE\d+$/.test(key)) { // the whole page list goes where the first of the old one was
      if (!listed) list.push(...order.map((address, i): [string, number] => [`PAGE${i + 1}`, address]))
      listed = true
      continue
    }
    const to = moved(key)
    if (!to) list.push([key, value])
    else list.push([to.key, key.startsWith('KEYWORD_') ? keywordAt(Number(value), to.number) : value])
  }
  if (!listed) throw new Error('a notebook with no pages listed, so nothing was added')
  for (const [name, address] of styles) if (!had.has(name)) list.push([`STYLE_${name}`, address])

  const footerNow = blocks.add(block(list))
  const file = Buffer.concat([notebook.subarray(0, footerAt), ...blocks.parts, ending(word, footerNow)])
  same(before, parse(file), after, pages.length)
  return { file, pages: added.map((_, i) => after + i + 1), note }
}

/** A page's template, for a new page beside it to share. None when the page has no background layer this can read. */
function backgroundOf(notebook: Uint8Array, page: Page | undefined): Background | undefined {
  const [style, at] = [one(page?.params.PAGESTYLE), Number(one(page?.params.BGLAYER))]
  if (!style || !Number.isInteger(at) || at <= 0 || at + 4 > notebook.length) return undefined
  const length = new DataView(notebook.buffer, notebook.byteOffset, notebook.byteLength).getUint32(at, true)
  const record = notebook.subarray(at + 4, at + 4 + length)
  if (!/<LAYERNAME:BGLAYER>/.test(Buffer.from(record).toString('latin1'))) return undefined
  return { style, md5: one(page?.params.PAGESTYLEMD5) ?? '0', record }
}

/** Checks the new file has every page the old one had, unchanged, with the new ones between. */
function same(before: SupernoteFile, now: SupernoteFile, after: number, count: number): void {
  const wrong = (what: string): never => { throw new Wrong(`the notebook didn't come out right (${what}), so nothing was added. This is a mistake in Freehand, not in the notebook`) }
  const to = (page: number): number => (page < after ? page : page + count)
  if (now.pages.length !== before.pages.length + count) wrong('its page count')
  if (JSON.stringify(now.header) !== JSON.stringify(before.header)) wrong('its header')
  for (const [i, page] of before.pages.entries()) {
    const twin = now.pages[to(i)]
    if (JSON.stringify(twin.params) !== JSON.stringify(page.params) || twin.layers.length !== page.layers.length) wrong(`page ${i + 1}`)
    for (const [l, layer] of page.layers.entries()) {
      const other = twin.layers[l]
      if (JSON.stringify(other.params) !== JSON.stringify(layer.params)) wrong(`page ${i + 1}'s layers`)
      if (Buffer.compare(Buffer.from(other.content ?? []), Buffer.from(layer.content ?? [])) !== 0) wrong(`page ${i + 1}'s ink`)
    }
    if (Buffer.compare(Buffer.from(twin.recognition ?? []), Buffer.from(page.recognition ?? [])) !== 0) wrong(`page ${i + 1}'s recognised text`)
  }
  const listed = <T extends { page: number }>(items: T[], also: (item: T) => unknown): string =>
    JSON.stringify(items.map((item) => [item.page, also(item)]))
  const shifted = <T extends { page: number }>(items: T[]): T[] => items.map((item) => ({ ...item, page: to(item.page) }))
  if (listed(now.keywords, (k) => [k.text, k.rect]) !== listed(shifted(before.keywords), (k) => [k.text, k.rect])) wrong('its keywords')
  if (listed(now.titles, (t) => [t.rect, t.level, t.content?.length]) !== listed(shifted(before.titles), (t) => [t.rect, t.level, t.content?.length])) wrong('its headings')
  if (listed(now.links, (l) => l.params) !== listed(shifted(before.links), (l) => l.params)) wrong('its links')
}
