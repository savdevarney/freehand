import { test } from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { main, notebooksIn } from './read-pages.ts'

const FIXTURE = join(import.meta.dirname, '../../src/devices/supernote/fixtures/blank-a6x-3.26.40-two-pages.note')

/** A drive with two notebooks (one in a subfolder), a config naming the notebooks folder, and a state folder. */
function setup(): { top: string; config: string; state: string; notes: string } {
  const top = mkdtempSync(join(tmpdir(), 'freehand-pages-test-'))
  const notes = join(top, 'drive', 'Supernote', 'Note')
  mkdirSync(join(notes, 'work'), { recursive: true })
  copyFileSync(FIXTURE, join(notes, 'Ideas.note'))
  copyFileSync(FIXTURE, join(notes, 'work', 'Plans.note'))
  copyFileSync(FIXTURE, join(notes, 'Ideas_CONFLICT_1.note'))
  writeFileSync(join(notes, 'Book.pdf'), '%PDF')
  const state = join(top, 'state')
  const config = join(top, 'config.yml')
  writeFileSync(config, `drive: ${join(top, 'drive')}\nnotebooks: [Supernote/Note]\non:\n  pages: {state: ${state}}\n`)
  return { top, config, state, notes }
}

test('a folder gives its notebooks and its subfolders\', and nothing else', () => {
  const { notes } = setup()
  assert.deepEqual(notebooksIn(notes), [join(notes, 'Ideas.note'), join(notes, 'work', 'Plans.note')])
  assert.deepEqual(notebooksIn(join(notes, 'Ideas.note')), [join(notes, 'Ideas.note')])
  assert.throws(() => notebooksIn(join(notes, 'gone')), /nothing at/)
})

test('pages scan runs bare: the notebooks and the state folder come from the config', () => {
  const { top, config, state } = setup()
  const out = join(top, 'out')
  const printed: string[] = [], said: string[] = []
  assert.equal(main(['scan', '--config', config, '--out', out, '--json'], (l) => printed.push(l), (l) => said.push(l)), 0)
  const report = JSON.parse(printed.join('\n')) as { out: string; notebooks: { notebook: string; pages: number }[] }
  assert.equal(report.out, out)
  assert.deepEqual(report.notebooks.map((n) => [n.notebook, n.pages]), [['ideas', 2], ['plans', 2]])
  assert.deepEqual(readdirSync(state).sort(), ['ideas.json', 'plans.json'], 'the state the watcher would keep')
  assert.match(said.join('\n'), /ideas: 2 pages/, 'a line for each notebook, for a person')
  // status and set find the same state with nothing said.
  const lines: string[] = []
  assert.equal(main(['status', '--config', config], (l) => lines.push(l)), 0)
  assert.equal(lines.length, 2)
  // --state before the command still works, as the watcher calls it, and needs no config.
  const other = join(top, 'other')
  assert.equal(main(['--state', other, 'scan', join(top, 'drive', 'Supernote', 'Note', 'Ideas.note'), '--out', out, '--json'], () => {}, () => {}), 0)
  assert.ok(existsSync(join(other, 'ideas.json')))
})
