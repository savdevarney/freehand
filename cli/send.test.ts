import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SendProblem, main, recordedAs, sentLine, titleOf } from './send.ts'
import { readDrive } from './config.ts'
import { COMMANDS, GROUPS, help, usage } from './freehand.ts'
import { UsageError } from '../src/args.ts'
import { wantsJson } from '../src/output.ts'
import { chromiumReady } from './chromium.ts'

const CLI = join(import.meta.dirname, 'freehand.ts')
const scratch = (): string => realpathSync(mkdtempSync(join(tmpdir(), 'freehand-send-')))

test('a title is the first heading, past the frontmatter, else the file name', () => {
  assert.equal(titleOf('notes/plan.md', '---\ntitle: x\n---\n\nIntro\n\n# The *plan* for `May`\n\n## Later\n'), 'The plan for May')
  assert.equal(titleOf('notes/My plan.md', 'No heading here.\n'), 'My plan')
  assert.equal(titleOf('a.markdown', '## Only a second-level heading\n'), 'a')
})

test('a file git has exactly as it is goes by its commit; any other goes by its path and the day', () => {
  const loose = join(scratch(), 'loose.md')
  writeFileSync(loose, '# Loose\n')
  assert.deepEqual(recordedAs(loose, 'proof', '2026-12-06'), { label: 'loose.md', version: '2026-12-06', ref: { kind: 'file', path: loose } })

  const repo = join(scratch(), 'notes')
  mkdirSync(join(repo, 'essays'), { recursive: true })
  const git = (...args: string[]): string => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()
  git('init', '-q')
  writeFileSync(join(repo, 'essays', 'one.md'), '# One\n')
  writeFileSync(join(repo, 'new.md'), '# New\n')
  git('add', 'essays/one.md')
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'one')
  const commit = git('rev-parse', 'HEAD')
  // No remote: the folder names the repo, and edits go straight to main.
  assert.deepEqual(recordedAs(join(repo, 'essays', 'one.md'), 'proof', '2026-12-06'), {
    label: 'notes: essays/one.md', version: `commit ${commit.slice(0, 7)}`,
    ref: { kind: 'git', repo: 'notes', path: 'essays/one.md', commit, edits: 'main' },
  })
  assert.equal('edits' in recordedAs(join(repo, 'essays', 'one.md'), 'copy', '2026-12-06').ref, false, 'a copy is never edited')
  git('remote', 'add', 'origin', 'git@github.com:someone/notes.git')
  assert.deepEqual(recordedAs(join(repo, 'essays', 'one.md'), 'proof', '2026-12-06').ref, { kind: 'git', repo: 'someone/notes', path: 'essays/one.md', commit, edits: 'pull-request' })
  // Not committed, or changed since: the commit wouldn't be these words.
  assert.equal(recordedAs(join(repo, 'new.md'), 'proof', '2026-12-06').ref.kind, 'file')
  writeFileSync(join(repo, 'essays', 'one.md'), '# One\n\nMore.\n')
  const dirty = recordedAs(join(repo, 'essays', 'one.md'), 'proof', '2026-12-06')
  assert.equal(dirty.ref.kind, 'file')
  assert.match(dirty.note ?? '', /aren't committed/)
})

test('what was sent, in a line', () => {
  assert.equal(sentLine({ title: 'Plan', mode: 'proof', round: 2, pages: 4 }, null), `Sent "Plan" as proof 2 (4 pages). It's on the device after its next sync.`)
  assert.equal(sentLine({ title: 'Plan', mode: 'copy', round: 1, pages: 1 }, '/tmp/out'), 'Made "Plan" as a reading copy (1 page) in /tmp/out.')
})

test('send says what is wrong before it renders anything', async () => {
  const dir = scratch()
  const drive = join(dir, 'drive')
  mkdirSync(join(drive, 'freehand'), { recursive: true })
  writeFileSync(join(drive, 'freehand', 'settings.json'), '{}')
  const said: string[] = []
  const say = (l: string): void => { said.push(l) }
  await assert.rejects(main([join(dir, 'nope.md'), '--drive', drive], say), /no file at/)
  writeFileSync(join(dir, 'paper.pdf'), '%PDF')
  await assert.rejects(main([join(dir, 'paper.pdf'), '--drive', drive], say), /isn't markdown/)
  writeFileSync(join(dir, 'a.md'), '# A\n')
  await assert.rejects(main([join(dir, 'a.md'), '--doc', 'not a doc', '--drive', drive], say), /--doc takes a Google Doc's link/)
  // No drive named, and no config to read one from.
  await assert.rejects(main([join(dir, 'a.md'), '--config', join(dir, 'none.yml')], say), (e: Error) => e instanceof SendProblem && /run freehand init/.test(e.message) && /--out <dir>/.test(e.message))
  // A drive nobody has set up: said plainly, before anything is rendered.
  await assert.rejects(main([join(dir, 'a.md'), '--drive', dir], say), (e: Error) => e instanceof SendProblem && /has no freehand\/settings\.json/.test(e.message))
  assert.ok(new SendProblem('x').code === 2)
})

test('the drive comes from the config, whatever else the config has', () => {
  const dir = scratch()
  writeFileSync(join(dir, 'config.yml'), `drive: ${dir}/drive\n`)
  assert.deepEqual(readDrive(join(dir, 'config.yml')), { drive: join(dir, 'drive'), settings: null })
  writeFileSync(join(dir, 'config.yml'), `drive: ${dir}/drive\nsettings: mine/settings.json\n`)
  assert.equal(readDrive(join(dir, 'config.yml')).settings, join(dir, 'drive', 'mine', 'settings.json'))
  writeFileSync(join(dir, 'config.yml'), 'notebooks: []\n')
  assert.throws(() => readDrive(join(dir, 'config.yml')), /has no drive/)
})

test('freehand lists every command under what it is for, and --help prints notes and runs nothing', () => {
  const listed = usage()
  for (const heading of Object.values(GROUPS)) assert.ok(listed.includes(`${heading}:`), heading)
  for (const [name, c] of Object.entries(COMMANDS)) {
    assert.ok(c.group in GROUPS, name)
    assert.match(help(name), /\S/, `${name} has notes`)
    assert.doesNotMatch(help(name), /node (skills|src|cli)\//, `${name}'s notes name the freehand command`)
  }
  assert.ok(listed.indexOf('  send ') < listed.indexOf('  render '), 'send comes first')
  // watch --help once started a watcher. Now it answers and exits.
  const r = spawnSync(process.execPath, [CLI, 'watch', '--help'], { encoding: 'utf8', timeout: 20000 })
  assert.equal(r.status, 0)
  assert.match(r.stdout, /--once/)
  assert.match(spawnSync(process.execPath, [CLI, 'send', '-h'], { encoding: 'utf8' }).stdout, /freehand send <file\.md>/)
})

test('JSON is for a pipe, or when asked', () => {
  assert.equal(wantsJson([], true), false)
  assert.equal(wantsJson(['--json'], true), true)
  assert.equal(wantsJson([], false), true)
})

test('an option send does not have stops it: a mistyped --plan never sends', async () => {
  const dir = scratch()
  writeFileSync(join(dir, 'a.md'), '# A\n')
  await assert.rejects(main(['--paln']), (e: Error) => e instanceof UsageError && /there is no --paln option: did you mean --plan\?/.test(e.message))
  await assert.rejects(main([join(dir, 'a.md'), '--tilte', 'A plan', '--out', dir]), /did you mean --title/)
  await assert.rejects(main([join(dir, 'a.md'), join(dir, 'a.md'), '--out', dir]), /one file or web address at a time/)
  await assert.rejects(main([join(dir, 'a.md'), '--plan', '--out', dir]), /--plan lists what a repo has due/)
  // Through the command, in a repo with a paper.yml: it stops with exit 2 and says which option, and sends nothing.
  writeFileSync(join(dir, 'paper.yml'), 'placed_by: local\ncopies: ["*.md"]\n')
  const r = spawnSync(process.execPath, [CLI, 'send', '--paln', '--drive', join(dir, 'drive')], { cwd: dir, encoding: 'utf8' })
  assert.equal(r.status, 2, r.stderr)
  assert.match(r.stderr, /freehand send: there is no --paln option: did you mean --plan\?\n`freehand send --help` lists its options\./)
})

test('a name that is not a command says so, even when every object has it', () => {
  for (const name of ['toString', 'constructor', '__proto__']) {
    const r = spawnSync(process.execPath, [CLI, name, '--help'], { encoding: 'utf8' })
    assert.equal(r.status, 2, name)
    assert.match(r.stderr, new RegExp(`freehand: no command "${name}"`))
  }
})

test('a command run through a symlink still runs', () => {
  const dir = scratch()
  symlinkSync(join(import.meta.dirname, '..'), join(dir, 'linked'), 'dir')
  for (const script of ['cli/send.ts', 'cli/init.ts', 'cli/watch.ts', 'skills/read/read-pages.ts', 'skills/apply/read-marks.ts', 'skills/send/send-to-paper.ts', 'src/devices/supernote/cli.ts']) {
    const r = spawnSync(process.execPath, [join(dir, 'linked', script), '--help'], { encoding: 'utf8', timeout: 20000 })
    assert.equal(r.status, 0, `${script}: ${r.stderr}`)
    assert.ok(r.stdout.split('\n').length > 5, `${script} printed its notes`)
  }
})

test('a title that starts with a dash is still a title', { skip: !(await chromiumReady()) && 'Chromium is not installed' }, async () => {
  const dir = scratch()
  writeFileSync(join(dir, 'a.md'), '# -5 ways to fail\n\nWords.\n')
  const said: string[] = []
  const code = await main([join(dir, 'a.md'), '--out', join(dir, 'x'), '--date', '2026-12-14'], (l) => said.push(l), () => {})
  assert.equal(code, 0, said.join('\n'))
  assert.match(said.join('\n'), /Made "-5 ways to fail"/)
})
