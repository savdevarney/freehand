import { test } from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEVICES } from '../../src/devices/index.ts'
import { desktopFolder } from '../../src/devices/remarkable/fixtures/desktop.ts'
import { metadata } from '../../src/devices/remarkable/fixtures/make.ts'
import { listedNotebooks, main, notebooksIn } from './read-pages.ts'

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

test("a reMarkable's notebooks are found in the desktop app's folder by the names the tablet shows, and the folder is never written", async () => {
  const desktop = await desktopFolder()
  const top = mkdtempSync(join(tmpdir(), 'freehand-pages-rm-'))
  const state = join(top, 'state')
  const before = snapshotOf(desktop)
  const config = join(top, 'config.yml')
  mkdirSync(join(top, 'drive', 'freehand'), { recursive: true })
  writeFileSync(join(top, 'drive', 'freehand', 'settings.json'), JSON.stringify({ freehand: 1, tablet: 'remarkable' }))
  writeFileSync(config, `drive: ${join(top, 'drive')}\nsettings: freehand/settings.json\nnotebooks: [${desktop}]\non:\n  pages: {state: ${state}}\n`)

  const found = listedNotebooks(desktop, [], DEVICES.remarkable)
  assert.deepEqual(found.map((d) => `${d.folder}/${d.name}`), ['Work/Journal'], 'notebooks only: no PDFs, no trash, no folders')
  assert.throws(() => listedNotebooks(join(desktop, 'nb1.metadata'), [], DEVICES.remarkable), /found in a folder/)
  assert.deepEqual(listedNotebooks(desktop, ['journal'], DEVICES.remarkable), [], 'a notebook the person left out stays out')

  const out = join(top, 'out')
  const printed: string[] = []
  assert.equal(main(['scan', '--config', config, '--out', out, '--json'], (l) => printed.push(l), () => {}), 0)
  const report = JSON.parse(printed.join('\n')) as { notebooks: { notebook: string; file: string; pages: number; counts: { new: number; blank: number }; waiting: { page: number; picture: string }[] }[] }
  assert.deepEqual(report.notebooks.map((n) => [n.notebook, n.file, n.pages, n.counts.new, n.counts.blank]), [['work-journal', 'Work/Journal', 2, 2, 1]])
  assert.ok(existsSync(report.notebooks[0].waiting[0].picture))
  assert.deepEqual(readdirSync(state), ['work-journal.json'])
  assert.deepEqual(snapshotOf(desktop), before, 'the desktop app\'s folder is read only')

  // A second scan finds nothing new; moved to another folder on the tablet, the notebook keeps its state.
  const scanAgain = (): { notebooks: { notebook: string; waiting: unknown[]; counts: { new: number; unchanged: number } }[] } => {
    const lines: string[] = []
    main(['scan', '--config', config, '--out', out, '--json'], (x) => lines.push(x), () => {})
    return JSON.parse(lines.join('\n'))
  }
  const again = scanAgain()
  assert.equal(again.notebooks[0].waiting.length, 1, 'a page still waiting is drawn again, as it is for a Supernote')
  writeFileSync(join(desktop, 'nb1.metadata'), metadata('Journal', { parent: '' }))
  const moved = scanAgain()
  assert.deepEqual(moved.notebooks.map((n) => [n.notebook, n.counts.new, n.counts.unchanged]), [['work-journal', 0, 2]], 'moved on the tablet: the same notebook, with the state it had')
})

/** Every file under a folder, with its size and time, to show that nothing was written. */
function snapshotOf(dir: string): string[] {
  const all: string[] = []
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p)
      else all.push(`${p}:${statSync(p).size}:${statSync(p).mtimeMs}`)
    }
  }
  walk(dir)
  return all.sort()
}
