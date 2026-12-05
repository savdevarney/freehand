/**
 * The layout of a Supernote file (.note, and the .mark beside a marked PDF), as far as Freehand
 * reads it. The file is blocks at byte addresses: each block is its length (4 bytes, little
 * endian) and then its bytes. A metadata block is text, `<KEY:VALUE><KEY:VALUE>...`; the last
 * 4 bytes of the file are the address of the footer, which has the addresses of everything else.
 *
 * Ratta doesn't publish the format. This follows supernotelib 0.7.3 (github.com/jya-dev/supernote-tool,
 * Apache-2.0), which Freehand used before, and is checked against its output page for page.
 */

/** The file versions this reads, the last eight characters of each file's signature. */
const VERSIONS = [
  '20200001', '20200005', '20200006', '20200007', '20200008', '20210009', '20210010', '20220011', '20220013',
  '20230014', '20230015', '20260016',
]
const LAYERS = ['MAINLAYER', 'LAYER1', 'LAYER2', 'LAYER3', 'BGLAYER']

/** A metadata block's values. A key that is there more than once holds every value, in order. */
export type Params = Record<string, string | string[]>

export interface Layer { params: Params; content: Uint8Array | undefined }

export interface Page {
  params: Params
  /** The page's layers as the file lists them: the writing layers, then the background. */
  layers: Layer[]
  /** The device's handwriting recognition, as stored: base64 of JSON. */
  recognition: Uint8Array | undefined
}

/** Left, top, width and height, in the page's pixels, as the file stores a rectangle. */
export type Rect = [left: number, top: number, width: number, height: number]

export interface Keyword { page: number; text: string; rect: Rect | undefined }
export interface Title { page: number; content: Uint8Array | undefined; rect: Rect | undefined; level: number }
/** A link the writer made from some ink: to a page, to a file, or to a web address. */
export interface Link { page: number; params: Params }

export interface SupernoteFile {
  /** The file version, for example 20230015. */
  version: number
  /** The newest version this knows, when the file is newer than that and was read the same way. */
  readAs: number | undefined
  header: Params
  footer: Params
  pages: Page[]
  keywords: Keyword[]
  titles: Title[]
  links: Link[]
  /** The screen the file was made for, in pixels. */
  width: number
  height: number
}

const strict = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

function int(value: string | string[] | undefined, what: string): number {
  if (typeof value !== 'string' || !/^\s*[+-]?\d+\s*$/.test(value)) throw new Error(`a Supernote file this can't read: ${what} is not a number`)
  return Number(value)
}

function one(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined
}

/** A rectangle stored as `left,top,width,height`, or undefined when it isn't there or isn't four numbers. */
function rect(value: string | string[] | undefined): Rect | undefined {
  const parts = one(value)?.split(',').map(Number)
  return parts?.length === 4 && parts.every(Number.isFinite) ? parts as Rect : undefined
}

export function parse(file: Uint8Array): SupernoteFile {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength)
  const signature = Buffer.from(file.subarray(4, 24)).toString('latin1')
  const version = /^SN_FILE_VER_(\d{8})$/.exec(signature)?.[1]
  if (!version) throw new Error('not a Supernote notebook or marks file')
  // A file newer than the newest version this knows is read the same way, and says so (supernotelib's
  // "loose" policy): a device update shouldn't stop the reading. The page checks its own pixel count,
  // so a layout that really changed still fails, on the page, with a message.
  const newest = VERSIONS[VERSIONS.length - 1]
  if (!VERSIONS.includes(version) && version < newest) throw new Error(`a Supernote file version this Freehand can't read (${version})`)
  const readAs = VERSIONS.includes(version) ? undefined : Number(newest)

  /** The bytes of the block at an address, or undefined when the address is 0: nothing there. */
  const block = (address: number): Uint8Array | undefined => {
    if (address === 0) return undefined
    if (address < 0 || address + 4 > file.length) throw new Error('a damaged Supernote file: an address is past its end')
    return file.subarray(address + 4, address + 4 + view.getUint32(address, true))
  }
  const params = (address: number): Params => {
    const bytes = block(address)
    const found: Params = {}
    if (!bytes) return found
    for (const [, key, value] of strict.decode(bytes).matchAll(/<([^:<>]+):([^\n]*?)>/g)) {
      const had = found[key]
      // An empty value is replaced, not kept beside the next one: what supernotelib does.
      if (!had || !had.length) found[key] = value
      else if (typeof had === 'string') found[key] = [had, value]
      else had.push(value)
    }
    return found
  }
  /** The addresses under every footer key that starts with a prefix, in the footer's order. */
  const addresses = (footer: Params, prefix: string): number[] =>
    Object.keys(footer).filter((k) => k.startsWith(prefix)).flatMap((k) => [footer[k]].flat().map((v) => int(v, k)))

  const footer = params(view.getUint32(file.length - 4, true))
  const header = params(int(footer.FILE_FEATURE, 'FILE_FEATURE'))

  const pages = Object.keys(footer).filter((k) => k.startsWith('PAGE')).map((k): Page => {
    const page = params(int(footer[k], k))
    const layers = Object.keys(page).filter((key) => LAYERS.includes(key)).map((key): Layer => {
      const layer = params(int(page[key], key))
      return { params: layer, content: layer.LAYERBITMAP === undefined ? undefined : block(int(layer.LAYERBITMAP, 'LAYERBITMAP')) }
    })
    return { params: page, layers, recognition: page.RECOGNTEXT === undefined ? undefined : block(int(page.RECOGNTEXT, 'RECOGNTEXT')) }
  })

  const keywords = addresses(footer, 'KEYWORD_').map((address): Keyword => {
    const keyword = params(address)
    const text = block(int(keyword.KEYWORDSITE, 'KEYWORDSITE'))
    return { page: int(keyword.KEYWORDPAGE, 'KEYWORDPAGE') - 1, text: text ? strict.decode(text) : '', rect: rect(keyword.KEYWORDRECT) ?? rect(keyword.KEYWORDRECTORI) }
  })
  // A title's page is in its footer key: TITLE_ and then the page number in four digits. A link's is too (LINKO_, LINKI_).
  const pagesOf = (prefix: string): number[] =>
    Object.keys(footer).filter((k) => k.startsWith(prefix)).flatMap((k) => [footer[k]].flat().map(() => int(k.slice(6, 10), k) - 1))
  const titlePages = pagesOf('TITLE_')
  const titles = addresses(footer, 'TITLE_').map((address, i): Title => {
    const title = params(address)
    return {
      page: titlePages[i],
      content: block(int(title.TITLEBITMAP, 'TITLEBITMAP')),
      // TITLERECT is the heading's ink; TITLERECTORI is the taller area the writer selected.
      rect: rect(title.TITLERECT) ?? rect(title.TITLERECTORI),
      level: Number(one(title.TITLELEVEL)) || 1,
    }
  })
  // Links are extra: a file whose links can't be read still has its pages.
  let links: Link[] = []
  try {
    const linkPages = pagesOf('LINK')
    links = addresses(footer, 'LINK').map((address, i): Link => ({ page: linkPages[i], params: params(address) }))
  } catch { links = [] }

  const manta = one(header.APPLY_EQUIPMENT) === 'N5' // the A5 X2 has a larger screen than the others
  return { version: Number(version), readAs, header, footer, pages, keywords, titles, links, width: manta ? 1920 : 1404, height: manta ? 2560 : 1872 }
}

/** A value that is there once, or undefined; and a stored rectangle. */
export { one, rect }
