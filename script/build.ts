/**
 * Builds the freehand Apps Script: script/main.ts and src/core.ts bundled into one plain file,
 * dist/Code.js, that you can paste into the Apps Script editor or push with clasp.
 *
 * Apps Script only runs (and only lists in its editor) top-level functions, so each entry point
 * exported by main.ts gets a one-line top-level function that calls into the bundle.
 *
 *   node script/build.ts           write dist/Code.js and dist/appsscript.json
 *   node script/build.ts --check   fail if the committed dist/ is out of date
 */
import { build } from 'esbuild'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const dist = join(here, 'dist')
const ENTRY_POINTS = ['setup', 'run', 'scanNow', 'status', 'dispatchNow', 'onDocsHomepage', 'onFileScopeGranted', 'allowThisDoc', 'sendFromPanel']

const header = `// freehand: built from script/main.ts and src/core.ts by \`npm run build\`. Don't edit this file:
// edit the source and rebuild. Paste it into the Apps Script editor as Code.gs, or push with clasp.
`
const result = await build({
  entryPoints: [join(here, 'main.ts')],
  bundle: true,
  write: false,
  format: 'iife',
  globalName: 'Freehand',
  target: 'es2020',
  charset: 'utf8',
  legalComments: 'none',
  banner: { js: header },
  footer: { js: '\n' + ENTRY_POINTS.map((f) => `function ${f}(e) { return Freehand.${f}(e); }`).join('\n') },
})
const code = result.outputFiles[0].text
const manifest = readFileSync(join(here, 'appsscript.json'), 'utf8')

if (process.argv.includes('--check')) {
  const stale = ['Code.js', 'appsscript.json'].filter((f, i) => {
    const p = join(dist, f)
    return !existsSync(p) || readFileSync(p, 'utf8') !== [code, manifest][i]
  })
  if (stale.length) {
    console.error(`script/dist is out of date (${stale.join(', ')}): run npm run build and commit it.`)
    process.exit(1)
  }
  console.log('script/dist is current.')
} else {
  mkdirSync(dist, { recursive: true })
  writeFileSync(join(dist, 'Code.js'), code)
  writeFileSync(join(dist, 'appsscript.json'), manifest)
  console.log(`wrote script/dist/Code.js (${code.length} bytes) and appsscript.json`)
}
