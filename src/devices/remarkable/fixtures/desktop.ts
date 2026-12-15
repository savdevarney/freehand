/**
 * A reMarkable desktop app's folder, made on disk for a test: what the app keeps of a tablet's
 * documents, as `<id>.metadata`, `<id>.content` and `<id>/<page>.rm`. Made from the four sample
 * pages (see NOTICE.md). Nothing here is a real person's document.
 *
 *   Work/                 a folder
 *     Journal             a notebook of two pages, the first with ink
 *   Reading - proof 1     a PDF of two pages, ink on its second
 *   Unmarked              a PDF with nothing written on it
 *   Old notes             a notebook in the trash
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PDFDocument } from 'pdf-lib'
import { metadata, sample } from './make.ts'

const json = JSON.stringify

/** A PDF of `pages` pages, each 6 x 8 in, as Freehand's own proofs are. */
export async function pdfOfPages(pages: number): Promise<Uint8Array> {
  const d = await PDFDocument.create()
  for (let i = 0; i < pages; i++) d.addPage([432, 576])
  return d.save()
}

export async function desktopFolder(over: { modified?: string } = {}): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'freehand-desktop-'))
  const put = (name: string, content: Uint8Array | string): void => {
    mkdirSync(join(dir, name.split('/').slice(0, -1).join('/')), { recursive: true })
    writeFileSync(join(dir, name), content)
  }
  const at = { lastModified: over.modified ?? '1765700000000' }
  put('fold1.metadata', metadata('Work', { type: 'CollectionType', ...at }))
  put('fold1.content', '{}')
  put('nb1.metadata', metadata('Journal', { parent: 'fold1', ...at }))
  put('nb1.content', json({ fileType: 'notebook', cPages: { pages: [{ id: 'p1' }, { id: 'p2' }] } }))
  put('nb1/p1.rm', sample('Wikipedia_highlighted_p1.rm'))
  put('pdf1.metadata', metadata('Reading - proof 1', at))
  put('pdf1.content', json({ fileType: 'pdf', cPages: { pages: [{ id: 'a', redir: { value: 0 } }, { id: 'b', redir: { value: 1 } }] } }))
  put('pdf1.pdf', await pdfOfPages(2))
  put('pdf1/b.rm', sample('Wikipedia_highlighted_p1.rm'))
  put('pdf2.metadata', metadata('Unmarked', at))
  put('pdf2.content', json({ fileType: 'pdf', cPages: { pages: [{ id: 'a', redir: { value: 0 } }] } }))
  put('pdf2.pdf', await pdfOfPages(1))
  put('old1.metadata', metadata('Old notes', { parent: 'trash', ...at }))
  put('old1.content', json({ fileType: 'notebook', cPages: { pages: [{ id: 'x' }] } }))
  put('old1/x.rm', sample('Wikipedia_highlighted_p1.rm'))
  return dir
}
