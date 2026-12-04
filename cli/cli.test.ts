import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Console, Effect, Fiber, Layer, TestClock, TestContext } from 'effect'
import * as NodeContext from '@effect/platform-node/NodeContext'
import { Action, Heartbeat, RETRY_MS, Source, StateStore, aliveFile, check, checkAt, commandAction, folderSource, jsonStateStore, noHeartbeat, stateLayer, type CheckResult, type State } from './watcher.ts'
import { launchAgent, loop } from './watch.ts'
import { COMMANDS, invocation } from './freehand.ts'
import { ALIVE_FILE } from '../src/watch.ts'

const CLI = join(import.meta.dirname, 'freehand.ts')

/** Runs an Effect for real, with files and programs from this computer. */
const go = <A, E>(e: Effect.Effect<A, E, NodeContext.NodeContext>): Promise<A> => Effect.runPromise(e.pipe(Effect.provide(NodeContext.layer)))

/** A folder, a command, and a state file: the ports a watch needs, as layers. */
const parts = (notes: string, command: string, stateFile: string) =>
  Layer.mergeAll(folderSource([notes]), commandAction(command), stateLayer(jsonStateStore(stateFile)), noHeartbeat)
const stateIn = (dir: string): string => join(dir, 'state.json')
const loadState = (file: string): Promise<State> => go(Effect.flatMap(jsonStateStore(file), (s) => s.load))
const saveState = (file: string, state: State): Promise<void> => go(Effect.flatMap(jsonStateStore(file), (s) => s.save(state)))
const NOW = Date.now()
const minutesAgo = (m: number): Date => new Date(NOW - m * 60000)

function folder(files: Record<string, number>): string {
  const dir = mkdtempSync(join(tmpdir(), 'freehand-watch-'))
  for (const [name, minutes] of Object.entries(files)) {
    writeFileSync(join(dir, name), 'x')
    utimesSync(join(dir, name), minutesAgo(minutes), minutesAgo(minutes))
  }
  return dir
}

test('every command points at a script that exists', () => {
  for (const [name, c] of Object.entries(COMMANDS)) assert.ok(existsSync(join(import.meta.dirname, '..', c.script)), name)
  assert.equal(invocation('marks', ['a.pdf'])[1].at(-1), 'a.pdf')
  const [uv, uvArgs] = invocation('marks', ['a.pdf'], true)
  assert.deepEqual([uv, uvArgs.slice(0, 3)], ['uv', ['run', '--quiet', '--script']], 'with uv, Python is a detail')
  assert.equal(invocation('marks', ['a.pdf'], false)[0], 'python3')
})

test('freehand lists its commands, runs one with its arguments, and passes its exit code on', () => {
  assert.match(execFileSync(process.execPath, [CLI], { encoding: 'utf8' }), /watch\s+watch the synced folders/)
  const good = mkdtempSync(join(tmpdir(), 'freehand-cli-'))
  const id = (n: number): { folderId: string } => ({ folderId: `1AbCdEfGhIjKlMnOpQrStUvWxYz0${n}` })
  writeFileSync(join(good, 'settings.json'), JSON.stringify({ freehand: 1, tablet: 'supernote', proofs: id(1), copies: id(2), sent: id(3) }))
  const ok = spawnSync(process.execPath, [CLI, 'check-settings', join(good, 'settings.json')], { encoding: 'utf8' })
  assert.equal(ok.status, 0, ok.stdout + ok.stderr)
  writeFileSync(join(good, 'bad.json'), '{"freehand": 1}')
  assert.equal(spawnSync(process.execPath, [CLI, 'check-settings', join(good, 'bad.json')]).status, 1)
  assert.equal(spawnSync(process.execPath, [CLI, 'nope']).status, 2)
})

test('watch: new pages in a quiet folder run the command once, with what changed', async () => {
  const notes = folder({ 'Ideas.note': 10, 'Book.pdf': 10, 'Ideas_CONFLICT_1.note': 10 })
  const work = mkdtempSync(join(tmpdir(), 'freehand-state-'))
  await saveState(stateIn(work), { lastSeen: minutesAgo(60).toISOString() })
  const out = join(work, 'ran.json')
  const layer = parts(notes, `printf '%s' "$FREEHAND_CHANGED" > '${out}'`, stateIn(work))
  const once = go(checkAt(NOW, 3 * 60000).pipe(Effect.provide(layer)))
  assert.equal(await once, 'run')
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')), [join(notes, 'Ideas.note')])
  assert.equal((await loadState(stateIn(work))).lastSeen, minutesAgo(10).toISOString())
  assert.equal(await go(checkAt(NOW, 3 * 60000).pipe(Effect.provide(layer))), 'none', 'nothing new since')
})

test('watch: a first check starts from now; a folder still syncing waits', async () => {
  const notes = folder({ 'Old.note': 600 })
  const work = mkdtempSync(join(tmpdir(), 'freehand-state-'))
  const layer = parts(notes, 'exit 1', stateIn(work))
  assert.equal(await go(checkAt(NOW, 3 * 60000).pipe(Effect.provide(layer))), 'start')
  writeFileSync(join(notes, 'New.note'), 'x') // just now
  assert.equal(await go(checkAt(Date.now(), 3 * 60000).pipe(Effect.provide(layer))), 'wait')
})

test('watch: a failed command keeps the changes, and tries again only after a while', async () => {
  const notes = folder({ 'Ideas.note': 10 })
  const work = mkdtempSync(join(tmpdir(), 'freehand-state-'))
  const since = minutesAgo(60).toISOString()
  await saveState(stateIn(work), { lastSeen: since })
  const layer = parts(notes, 'exit 3', stateIn(work))
  const at = (now: number): Promise<CheckResult> => go(checkAt(now, 3 * 60000).pipe(Effect.provide(layer)))
  assert.equal(await at(NOW), 'failed')
  assert.equal((await loadState(stateIn(work))).lastSeen, since)
  assert.equal(await at(NOW + 60000), 'retry-later')
  assert.equal(await at(NOW + RETRY_MS + 1), 'failed', 'tried again')
})

test('watch: the ports can be swapped for fakes, so the rules run with no files or programs at all', async () => {
  const saved: State[] = []
  const ran: string[][] = []
  const fakes = Layer.mergeAll(
    Layer.succeed(Source, { list: Effect.succeed([{ name: 'a.note', modifiedTime: minutesAgo(10).toISOString() }]) }),
    Layer.succeed(Action, { run: (changed) => Effect.sync(() => { ran.push(changed.map((c) => c.name)) }) }),
    Layer.succeed(StateStore, { load: Effect.succeed({ lastSeen: minutesAgo(60).toISOString() }), save: (s) => Effect.sync(() => { saved.push(s) }) }),
    noHeartbeat,
  )
  // No NodeContext: nothing here needs the computer. The test clock stands in for time.
  const result = await Effect.runPromise(Effect.gen(function* () {
    yield* TestClock.setTime(NOW)
    return yield* check(3 * 60000)
  }).pipe(Effect.provide(fakes), Effect.provide(TestContext.TestContext)))
  assert.equal(result, 'run')
  assert.deepEqual(ran, [['a.note']])
  assert.deepEqual(saved, [{ lastSeen: minutesAgo(10).toISOString() }])
})

test('watch: the alive file is written for the freehand script, but not on every check', async () => {
  const inbox = mkdtempSync(join(tmpdir(), 'freehand-inbox-'))
  const beat = (now: number): Promise<void> => go(Effect.flatMap(Heartbeat, (h) => h.beat(now)).pipe(Effect.provide(aliveFile(inbox))))
  await beat(NOW)
  const first = readFileSync(join(inbox, ALIVE_FILE), 'utf8')
  assert.deepEqual(JSON.parse(first), { at: new Date(NOW).toISOString() })
  await beat(NOW + 30000)
  assert.equal(readFileSync(join(inbox, ALIVE_FILE), 'utf8'), first, 'too soon to write again')
})

test('watch: the loop checks on a schedule until it is stopped, and stops between checks', async () => {
  let checks = 0
  const setup = { check: Effect.sync(() => { checks++ }), everyMs: 30000 }
  const seen = await Effect.runPromise(Effect.gen(function* () {
    const running = yield* Effect.fork(loop(setup))
    yield* TestClock.adjust('30 seconds')
    yield* TestClock.adjust('30 seconds')
    yield* TestClock.adjust('15 seconds')
    const so_far = checks
    yield* Fiber.interrupt(running)
    yield* TestClock.adjust('60 seconds')
    return { so_far, after: checks }
  }).pipe(Effect.provide(TestContext.TestContext)))
  assert.deepEqual(seen, { so_far: 3, after: 3 }, 'a check now, then one every 30 seconds; none after the stop')
})

test('watch: a failing check is reported and the loop carries on', async () => {
  let checks = 0
  const lines: string[] = []
  const capture = { ...Effect.runSync(Console.consoleWith(Effect.succeed)), error: (...a: unknown[]) => Effect.sync(() => { lines.push(a.join(' ')) }) }
  const setup = { check: Effect.suspend(() => (++checks === 1 ? Effect.die(new Error('boom')) : Effect.void)), everyMs: 1000 }
  await Effect.runPromise(Effect.gen(function* () {
    const running = yield* Effect.fork(loop(setup))
    yield* TestClock.adjust('1 second')
    yield* Fiber.interrupt(running)
  }).pipe(Effect.withConsole(capture), Effect.provide(TestContext.TestContext)))
  assert.equal(checks, 2)
  assert.match(lines[0], /watch: .*boom/)
})

test('watch: the launch agent runs the same check every minute, with its arguments escaped', () => {
  const plist = launchAgent(['/node', '/freehand/cli/watch.ts', '/a b', '--run', 'x && y'], '/log', '/opt/homebrew/bin:/usr/bin')
  assert.match(plist, /<key>PATH<\/key><string>\/opt\/homebrew\/bin:\/usr\/bin<\/string>/)
  assert.match(plist, /<string>x &amp;&amp; y<\/string>/)
  assert.match(plist, /<key>StartInterval<\/key><integer>60<\/integer>/)
})

test('watch: the command line checks its folders', () => {
  const r = spawnSync(process.execPath, [CLI, 'watch', '/no/such/folder', '--run', 'true'], { encoding: 'utf8' })
  assert.equal(r.status, 2)
  assert.match(r.stderr, /not a folder: \/no\/such\/folder/)
  const notes = folder({})
  const state = join(mkdtempSync(join(tmpdir(), 'freehand-state-')), 's.json')
  mkdirSync(join(notes, 'sub'))
  const once = spawnSync(process.execPath, [CLI, 'watch', notes, '--run', 'true', '--state', state, '--once'], { encoding: 'utf8' })
  assert.equal(once.status, 0, once.stderr)
  assert.match(once.stdout, /first check, watching from now/)
})

test('watch: Ctrl-C / SIGTERM on the running command stops it cleanly, mid-check', async () => {
  const top = mkdtempSync(join(tmpdir(), 'freehand-term-'))
  const marks = join(top, 'marks')
  mkdirSync(marks)
  writeFileSync(join(marks, 'Doc.pdf.mark'), 'ink')
  utimesSync(join(marks, 'Doc.pdf.mark'), minutesAgo(10), minutesAgo(10))
  const [seen, pidFile, stateFile] = ['scratch.txt', 'pid.txt', 'state.json'].map((f) => join(top, f))
  const before = { lastSeen: minutesAgo(60).toISOString() }
  writeFileSync(stateFile, JSON.stringify({ marks: before }))
  const config = join(top, 'config.yml')
  writeFileSync(config, `marks: [${marks}]\nstate: ${stateFile}\nevery_seconds: 1\non:\n  marks:\n    then: printf '%s' "$FREEHAND_MARKS" > '${seen}'; echo $$ > '${pidFile}'; sleep 60\n`)

  const child = spawn(process.execPath, [join(import.meta.dirname, 'watch.ts'), '--config', config], { stdio: 'ignore' })
  const exited = new Promise<number | null>((done) => child.on('exit', done))
  for (let i = 0; i < 200 && !(existsSync(pidFile) && readFileSync(pidFile, 'utf8').trim()); i++) await new Promise((r) => setTimeout(r, 50))
  const scratch = readFileSync(seen, 'utf8')
  const pid = Number(readFileSync(pidFile, 'utf8'))
  assert.ok(existsSync(scratch), 'the check is running, with its scratch folder')

  child.kill('SIGTERM')
  assert.equal(await exited, 0, 'a stop is not a failure')
  assert.ok(!existsSync(scratch), 'the scratch folder is gone')
  assert.throws(() => process.kill(pid, 0), /ESRCH/, 'the command was stopped, not left running')
  assert.deepEqual(JSON.parse(readFileSync(stateFile, 'utf8')), { marks: before }, 'the unfinished check saved nothing')
})
