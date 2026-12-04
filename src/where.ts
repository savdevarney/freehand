/**
 * Where Freehand's own files are, whether it runs from source (`node cli/freehand.ts`, in a clone or
 * in CI) or from its build (dist/, as installed from npm, because Node won't run .ts files inside
 * node_modules). Node only: the Apps Script never imports this.
 */
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url)) // <root>/src, or <root>/dist/src when built
/** Running from the build. */
export const BUILT = import.meta.url.endsWith('.js')
/** The package's root, where package.json is. */
export const ROOT = join(here, BUILT ? '../..' : '..')

/** A file that ships as it is (Python, YAML, the .ts sources), by its path in the repo. */
export function source(path: string): string {
  return join(ROOT, path)
}

/** A TypeScript script, by its path in the repo, as it runs here: the .ts itself, or its build. */
export function runnable(path: string): string {
  return BUILT ? join(ROOT, 'dist', path.replace(/\.ts$/, '.js')) : join(ROOT, path)
}
