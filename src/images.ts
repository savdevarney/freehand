/**
 * The pictures in a piece of HTML, for the two places that must not let a web page choose what a
 * computer loads: clipping (skills/send/clip.ts) and rendering (skills/send/render.ts). Pure: no Node
 * APIs, so it can be tested without a browser.
 */

/** An element that can load something. `img` is a picture; the rest are media or embeds, which a printed page has no use for. */
const TAG = /<(img|source|video|audio|track|embed|object|iframe|input|image|use)\b(?:"[^"]*"|'[^']*'|[^'">])*>/gi
const ATTR = /\s([a-z][a-z0-9:_-]*)\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+)/gi

/** An attribute's value, unquoted. */
const unquote = (v: string): string => (/^["']/.test(v) ? v.slice(1, -1) : v)

/**
 * Rewrites the pictures in `html`. For each `<img>`, `change` gets the address it loads and says
 * what to load instead: a new address, or null to leave the picture out. Every other element that
 * can load something (video, audio, a source, an embed, a frame) is left out, and so is any `style`
 * attribute that names an address, and `srcset`, `poster` and `data-*` addresses: only the one
 * `src` is ever loaded.
 */
export function rewritePictures(html: string, change: (src: string) => string | null): string {
  // Each picture kept is set aside behind a marker, and the rest is gone over again until nothing
  // changes: taking out one element must not leave the pieces of another behind ("<ifr<iframe>ame>").
  const kept: string[] = []
  let out = html.replace(/\u0000/g, '')
  let before: string
  do {
    before = out
    out = out.replace(TAG, (tag, name: string) => {
      if (name.toLowerCase() !== 'img') return ''
      const attrs: Record<string, string> = {}
      for (const m of tag.matchAll(ATTR)) attrs[m[1].toLowerCase()] = unquote(m[2])
      const first = attrs.srcset?.split(',')[0]?.trim().split(/\s+/)[0]
      const src = attrs.src ?? first
      if (!src) return ''
      const to = change(src.replace(/&amp;/g, '&'))
      if (to === null) return ''
      const alt = attrs.alt === undefined ? '' : ` alt="${escapeAttr(attrs.alt)}"`
      kept.push(`<img src="${escapeAttr(to)}"${alt}>`)
      return `\u0000${kept.length - 1}\u0000`
    })
    out = out.replace(/\sstyle\s*=\s*("[^"]*"|'[^']*')/gi, (all, v: string) => (/url\s*\(|image-set\s*\(|@import/i.test(v) ? '' : all))
  } while (out !== before)
  // Nothing that can load is left, but should one ever be, it reads as text: its "<" is escaped.
  out = out.replace(/<(?=\s*\/?\s*(?:img|source|video|audio|track|embed|object|iframe|input|image|use)\b)/gi, '&lt;')
  return out.replace(/\u0000(\d+)\u0000/g, (_, i: string) => kept[Number(i)])
}

/** The addresses the `<img>` elements of `html` load. */
export function pictureSources(html: string): string[] {
  const found: string[] = []
  rewritePictures(html, (src) => { found.push(src); return src })
  return found
}

function escapeAttr(s: string): string {
  return s.replace(/&(?!(?:[a-z]+|#\d+|#x[0-9a-f]+);)/gi, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
}

/** Whether an address is a data: URI, which carries its own bytes and reaches nowhere. */
export const isData = (src: string): boolean => /^data:/i.test(src.trim())
