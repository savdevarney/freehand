/**
 * Copies the brand's pictures into the docs project before it builds, so the docs use the repo's
 * own files and never a second copy to keep current. What it writes is git-ignored.
 *
 *   site/images/mark-small.svg     ->  public/mark.svg                         the logo
 *   site/favicon.svg               ->  public/favicon.svg                      the tab icon
 *   site/images/{loop,seams}.svg   ->  src/assets/                             the loop and the seams
 *
 * The site's copies, not brand/ or docs/images: they carry a stylesheet that turns them light on
 * dark when the reader's system is dark (brand/draw.py, themed()). The README's stay on white.
 */
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = join(dirname(fileURLToPath(import.meta.url)), '..')
const repo = join(here, '..')

function copy(from: string, to: string): void {
  mkdirSync(dirname(join(here, to)), { recursive: true })
  copyFileSync(join(repo, from), join(here, to))
}

copy('site/images/mark-small.svg', 'public/mark.svg')
copy('site/favicon.svg', 'public/favicon.svg')
for (const name of readdirSync(join(repo, 'docs/images')).filter((f) => f.endsWith('.svg'))) copy(`site/images/${name}`, `src/assets/${name}`)
