/** Drawing marked pages: what `freehand marks` and `freehand marks scan` share. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { MarkedPage } from '../../src/devices/device.ts'
import { readMarkedPage, type Marked } from '../../src/ink/marks.ts'
import { openPdf } from '../../src/ink/pdf.ts'
import { encodePng, type Gray } from '../../src/ink/raster.ts'
import { strip } from '../../src/ink/text.ts'

export interface Page { page: number; picture: string; page_text: string; marked: Marked[]; handwriting: string }

/** Draws marked pages over the PDF's own (a file, or its bytes), as `<out>/page-<n>.png`. Pages the PDF doesn't have are left out. */
export async function drawMarked(pdfPath: string | Uint8Array, marked: readonly { page: MarkedPage; ink: Gray }[], out: string): Promise<Page[]> {
  mkdirSync(out, { recursive: true })
  const pdf = await openPdf(typeof pdfPath === 'string' ? readFileSync(pdfPath) : pdfPath)
  const pages: Page[] = []
  try {
    for (const { page, ink } of marked) {
      if (page.page < 1 || page.page > pdf.pages) continue
      const read = await readMarkedPage(page, ink, await pdf.page(page.page), strip)
      const picture = join(out, `page-${page.page}.png`)
      writeFileSync(picture, encodePng(read.picture))
      pages.push({ page: read.page, picture, page_text: read.page_text, marked: read.marked, handwriting: read.handwriting })
    }
  } finally {
    await pdf.close()
  }
  return pages.sort((a, b) => a.page - b.page)
}
