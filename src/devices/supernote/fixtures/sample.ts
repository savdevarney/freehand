/** Builds small made-up Supernote files for tests, the same shape a device writes. */
import type { Gray } from '../../../ink/raster.ts'

export interface SampleLayer { name: string; type?: string; content?: Uint8Array; protocol?: string }
export interface SamplePage {
  layers: SampleLayer[]
  /** The layers from top to bottom, as LAYERSEQ. */
  order?: string
  params?: Record<string, string>
  /** What the device's handwriting recognition stores: lines of text and where each sits. */
  recognition?: { label: string; y: number }[]
}
export interface Sample {
  version?: string
  header?: Record<string, string>
  pages: SamplePage[]
  /** `page` counts from 1, as the file does. `rect` is left, top, width, height. */
  keywords?: { page: number; text: string; rect?: string }[]
  /** Headings: where each one's ink is, and its level. */
  titles?: { page: number; rect: string; level?: number }[]
  /** Links: `type` 0 is a page, 1 a file, 4 a web address; `target` is the path or address. */
  links?: { page: number; type: number; incoming?: boolean; rect?: string; target?: string; fileId?: string; pageId?: string }[]
  /** For a .mark: the PDF page number of each page. */
  pdfPages?: number[]
}

const block = (params: Record<string, string>): Uint8Array => Buffer.from(Object.entries(params).map(([k, v]) => `<${k}:${v}>`).join(''), 'utf8')

/** A layer's picture run-length encoded: black for ink, see-through for everything else. */
export function encodeRle(picture: Gray): Uint8Array {
  const out: number[] = []
  const { data } = picture
  for (let i = 0; i < data.length;) {
    const code = data[i] < 128 ? 0x61 : 0x62
    let run = 1
    while (i + run < data.length && (data[i + run] < 128) === (data[i] < 128) && run < 128) run++
    out.push(code, run - 1)
    i += run
  }
  return Uint8Array.from(out)
}

export function sampleFile(sample: Sample): Uint8Array {
  const parts: Uint8Array[] = [Buffer.from(`note${`SN_FILE_VER_${sample.version ?? '20230015'}`}`, 'latin1')]
  let length = parts[0].length
  /** Appends a block (its length, then its bytes) and returns its address. */
  const add = (bytes: Uint8Array): number => {
    const address = length
    const size = Buffer.alloc(4)
    size.writeUInt32LE(bytes.length)
    parts.push(size, bytes)
    length += 4 + bytes.length
    return address
  }
  const footer: Record<string, string> = {}
  footer.FILE_FEATURE = String(add(block({ APPLY_EQUIPMENT: 'N6', FILE_RECOGN_TYPE: '1', ...sample.header })))
  sample.pages.forEach((page, i) => {
    const params: Record<string, string> = { PAGESTYLE: 'style_white', LAYERINFO: 'none', LAYERSEQ: page.order ?? page.layers.map((l) => l.name).join(','), ...page.params }
    for (const layer of page.layers) {
      const bitmap = layer.content ? add(layer.content) : 0
      params[layer.name] = String(add(block({ LAYERTYPE: layer.type ?? 'NOTE', LAYERPROTOCOL: layer.protocol ?? 'RATTA_RLE', LAYERNAME: layer.name, LAYERBITMAP: String(bitmap) })))
    }
    if (page.recognition) {
      const stored = { elements: [{ type: 'Raw Content' }, ...page.recognition.map((r) => ({ type: 'Text', label: r.label, words: [{ label: r.label, 'bounding-box': { x: 10, y: r.y, width: 50, height: 6 } }] }))] }
      params.RECOGNSTATUS = '1'
      params.RECOGNTEXT = String(add(Buffer.from(Buffer.from(JSON.stringify(stored), 'utf8').toString('base64'), 'latin1')))
    }
    footer[`PAGE${sample.pdfPages?.[i] ?? i + 1}`] = String(add(block(params)))
  })
  for (const [i, keyword] of (sample.keywords ?? []).entries()) {
    const site = add(Buffer.from(keyword.text, 'utf8'))
    footer[`KEYWORD_${String(keyword.page).padStart(4, '0')}${String(i).padStart(4, '0')}`] = String(add(block({ KEYWORDPAGE: String(keyword.page), ...(keyword.rect ? { KEYWORDRECT: keyword.rect, KEYWORDRECTORI: keyword.rect } : {}), KEYWORDSITE: String(site) })))
  }
  for (const [i, title] of (sample.titles ?? []).entries()) {
    const bitmap = add(Uint8Array.from([0x61, 0x00]))
    footer[`TITLE_${String(title.page).padStart(4, '0')}${String(i).padStart(4, '0')}`] = String(add(block({ TITLESEQNO: '0', TITLELEVEL: String(title.level ?? 1), TITLERECT: title.rect, TITLERECTORI: title.rect, TITLEBITMAP: String(bitmap), TITLEPROTOCOL: 'RATTA_RLE' })))
  }
  for (const [i, link] of (sample.links ?? []).entries()) {
    const bitmap = add(Uint8Array.from([0x61, 0x00]))
    footer[`LINK${link.incoming ? 'I' : 'O'}_${String(link.page).padStart(4, '0')}${String(i).padStart(4, '0')}`] = String(add(block({
      LINKTYPE: String(link.type), LINKINOUT: link.incoming ? '1' : '0', LINKBITMAP: String(bitmap), LINKTIMESTAMP: '20260101000000000000',
      LINKRECT: link.rect ?? '10,20,30,40', LINKFILE: Buffer.from(link.target ?? '', 'utf8').toString('base64'),
      LINKFILEID: link.fileId ?? 'none', PAGEID: link.pageId ?? 'none',
    })))
  }
  const address = Buffer.alloc(4)
  address.writeUInt32LE(add(block(footer)))
  return Buffer.concat([...parts, address])
}
