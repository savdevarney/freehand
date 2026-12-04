/**
 * Copies the brand's pictures into the docs project before it builds, so the docs use the repo's
 * own files and never a second copy to keep current. What it writes is git-ignored.
 *
 *   brand/freehand-mark-small.svg  ->  public/mark.svg                         the logo
 *   site/favicon.svg               ->  public/favicon.svg                      the tab icon
 *   docs/images/*.svg              ->  src/assets/                             the loop and the seams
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

copy('brand/freehand-mark-small.svg', 'public/mark.svg')
copy('site/favicon.svg', 'public/favicon.svg')
for (const name of readdirSync(join(repo, 'docs/images')).filter((f) => f.endsWith('.svg'))) copy(`docs/images/${name}`, `src/assets/${name}`)
