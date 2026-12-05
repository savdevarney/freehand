import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fetchNotebooks, type Drive, type DriveFile } from './fetch-notebooks.ts'

/** A stand-in for Google Drive: a list of files, and a record of which were downloaded. */
function fakeDrive(files: DriveFile[]): Drive & { downloaded: string[]; folders: string[] } {
  const drive = {
    downloaded: [] as string[], folders: [] as string[],
    async list(folder: string) { drive.folders.push(folder); return files },
    async download(file: DriveFile, path: string) { drive.downloaded.push(file.name); writeFileSync(path, `the bytes of ${file.name}`) },
  }
  return drive
}

function setup(): { state: string; out: string; options: { folder: string; state: string; out: string; all: boolean; exclude: string } } {
  const root = mkdtempSync(join(tmpdir(), 'freehand-fetch-test-'))
  const [state, out] = [join(root, 'state'), join(root, 'out')]
  return { state, out, options: { folder: 'FOLDER', state, out, all: false, exclude: '' } }
}

const files: DriveFile[] = [
  { id: 'id-b', name: 'Beta.note', modifiedTime: '2026-11-02T10:00:00.000Z', size: '2500000' },
  { id: 'id-a', name: 'Alpha ✦.note', modifiedTime: '2026-11-01T10:00:00.000Z' },
]

test('a first run downloads every notebook and records when each last changed', async (t) => {
  t.mock.method(console, 'log', () => {})
  const s = setup(), drive = fakeDrive(files), lines: string[] = []
  const paths = await fetchNotebooks(s.options, drive, (l) => lines.push(l))
  assert.deepEqual(paths, [join(s.out, 'Beta.note'), join(s.out, 'Alpha ✦.note')])
  assert.deepEqual(drive.folders, ['FOLDER'])
  assert.equal(readFileSync(paths[0], 'utf8'), 'the bytes of Beta.note')
  assert.deepEqual(lines, ['downloading Beta.note (2.5 MB)', 'downloading Alpha ✦.note (0.0 MB)'])
  // sorted by id, modifiedTime before name, and characters outside ASCII escaped: the record as it has always been written
  assert.equal(readFileSync(join(s.state, '_drive.json'), 'utf8'), `{
  "id-a": {
    "modifiedTime": "2026-11-01T10:00:00.000Z",
    "name": "Alpha \\u2726.note"
  },
  "id-b": {
    "modifiedTime": "2026-11-02T10:00:00.000Z",
    "name": "Beta.note"
  }
}
`)
})

test('the next run downloads only what changed since, and --all downloads everything again', async (t) => {
  t.mock.method(console, 'log', () => {})
  const s = setup(), lines: string[] = []
  await fetchNotebooks(s.options, fakeDrive(files), () => {})

  const same = fakeDrive(files)
  assert.deepEqual(await fetchNotebooks(s.options, same, (l) => lines.push(l)), [])
  assert.deepEqual([same.downloaded, lines], [[], ['nothing changed in Drive']])

  const changed = fakeDrive([{ ...files[0], modifiedTime: '2026-12-01T08:00:00.000Z' }, files[1]])
  assert.deepEqual(await fetchNotebooks(s.options, changed, () => {}), [join(s.out, 'Beta.note')])
  assert.equal((JSON.parse(readFileSync(join(s.state, '_drive.json'), 'utf8')) as Record<string, { modifiedTime: string }>)['id-b'].modifiedTime, '2026-12-01T08:00:00.000Z')

  const all = fakeDrive(files)
  await fetchNotebooks({ ...s.options, all: true }, all, () => {})
  assert.deepEqual(all.downloaded, ['Beta.note', 'Alpha ✦.note'])
})

test('only notebooks are downloaded: not other files, conflict copies, excluded names, or a name that is a path', async (t) => {
  t.mock.method(console, 'log', () => {})
  const s = setup()
  const drive = fakeDrive([
    { id: '1', name: 'Keep.note', modifiedTime: 't' }, { id: '2', name: 'Paper.pdf', modifiedTime: 't' }, { id: '3', name: 'Keep_CONFLICT_20261101.note', modifiedTime: 't' },
    { id: '4', name: 'Scratch.note', modifiedTime: 't' }, { id: '5', name: 'Old Stuff.note', modifiedTime: 't' }, { id: '6', name: '../../escape.note', modifiedTime: 't' }, { id: '7', name: 'a\\b.note', modifiedTime: 't' },
  ])
  await fetchNotebooks({ ...s.options, exclude: 'scratch.note, Old Stuff.note,' }, drive, () => {})
  assert.deepEqual(drive.downloaded, ['Keep.note'])
  assert.deepEqual(readdirSync(s.out), ['Keep.note'])
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(s.state, '_drive.json'), 'utf8')) as object), ['1'])
})

test('in GitHub Actions the step\'s output says whether anything changed, and nothing is written when nothing did', async (t) => {
  t.mock.method(console, 'log', () => {})
  const s = setup()
  const output = join(mkdtempSync(join(tmpdir(), 'freehand-fetch-test-')), 'output')
  const before = process.env.GITHUB_OUTPUT
  process.env.GITHUB_OUTPUT = output
  try {
    await fetchNotebooks(s.options, fakeDrive([]), () => {})
    assert.ok(!existsSync(s.out) && !existsSync(s.state))
    await fetchNotebooks(s.options, fakeDrive(files), () => {})
    assert.equal(readFileSync(output, 'utf8'), 'changed=false\nchanged=true\n')
  } finally {
    if (before === undefined) delete process.env.GITHUB_OUTPUT
    else process.env.GITHUB_OUTPUT = before
  }
})

test('a download that fails stops the run before anything is recorded, so the next run tries again', async (t) => {
  t.mock.method(console, 'log', () => {})
  const s = setup()
  const drive: Drive = { list: async () => files, download: async () => { throw new Error('Google Drive answered 503') } }
  await assert.rejects(fetchNotebooks(s.options, drive, () => {}), /503/)
  assert.ok(!existsSync(join(s.state, '_drive.json')))
})

test('the record is the list of notebooks that exist: one deleted in Drive is forgotten, and a renamed one has its new name', async (t) => {
  t.mock.method(console, 'log', () => {})
  const s = setup()
  await fetchNotebooks(s.options, fakeDrive(files), () => {})
  const record = (): Record<string, { name: string }> => JSON.parse(readFileSync(join(s.state, '_drive.json'), 'utf8')) as Record<string, { name: string }>
  assert.deepEqual(Object.keys(record()), ['id-a', 'id-b'])

  // Beta is renamed without changing, and Alpha is deleted: nothing to download, and the record still follows.
  const drive = fakeDrive([{ ...files[0], name: 'Beta, renamed.note' }])
  assert.deepEqual(await fetchNotebooks(s.options, drive, () => {}), [])
  assert.deepEqual(drive.downloaded, [])
  assert.deepEqual(record(), { 'id-b': { modifiedTime: files[0].modifiedTime, name: 'Beta, renamed.note' } })
})
