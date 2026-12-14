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
  return html
    .replace(TAG, (tag, name: string) => {
      if (name.toLowerCase() !== 'img') return ''
      const attrs: Record<string, string> = {}
      for (const m of tag.matchAll(ATTR)) attrs[m[1].toLowerCase()] = unquote(m[2])
      const first = attrs.srcset?.split(',')[0]?.trim().split(/\s+/)[0]
      const src = attrs.src ?? first
      if (!src) return ''
      const to = change(src.replace(/&amp;/g, '&'))
      if (to === null) return ''
      const alt = attrs.alt === undefined ? '' : ` alt="${escapeAttr(attrs.alt)}"`
      return `<img src="${escapeAttr(to)}"${alt}>`
    })
    .replace(/\sstyle\s*=\s*("[^"]*"|'[^']*')/gi, (all, v: string) => (/url\s*\(|image-set\s*\(|@import/i.test(v) ? '' : all))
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
