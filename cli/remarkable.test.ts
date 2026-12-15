import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { UsageError } from '../src/args.ts'
import { FakeCloud } from '../src/devices/remarkable/send/fixtures/fake-cloud.ts'
import { tokenPath } from '../src/devices/remarkable/send/token.ts'
import { desktopFolder } from '../src/devices/remarkable/fixtures/desktop.ts'
import { COMMANDS, help } from './freehand.ts'
import { pairMain, statusLines } from './remarkable.ts'

const home = (): string => mkdtempSync(join(tmpdir(), 'freehand-home-'))

test('pair: a code becomes a token kept for you alone, and the token is never said', async () => {
  const fake = new FakeCloud()
  const h = home()
  const said: string[] = []
  await pairMain('  ABCD1234 ', { home: h, fetch: fake.fetch as typeof fetch, log: (l) => said.push(l) })
  const file = tokenPath(h)
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).deviceToken, 'DEVICE-TOKEN-SECRET')
  const text = said.join('\n')
  assert.ok(!text.includes('DEVICE-TOKEN-SECRET') && !text.includes('ABCD1234'), 'neither the token nor the code is echoed')
  assert.match(text, /^Paired\. Saved in .*remarkable\.json, readable by you alone/)
  assert.deepEqual(fake.log.map((l) => `${l.method} ${l.path}`), ['POST /token/json/2/device/new'], 'one call, to pair, and nothing else')

  said.length = 0
  await pairMain('EFGH5678', { home: h, fetch: fake.fetch as typeof fetch, log: (l) => said.push(l) })
  assert.match(said.join('\n'), /Paired again; the old pairing is replaced/)
})

test('pair, with no code: says where to get one and asks at a prompt; a wrong code says so and keeps nothing', async () => {
  const fake = new FakeCloud()
  const h = home()
  const said: string[] = []
  const asked: string[] = []
  await pairMain(undefined, { home: h, fetch: fake.fetch as typeof fetch, log: (l) => said.push(l), ask: async (q) => { asked.push(q); return 'ABCD1234' } })
  assert.match(said[0], /https:\/\/my\.remarkable\.com\/device\/desktop\/connect/)
  assert.equal(asked.length, 1)

  const h2 = home()
  const no: typeof fetch = (async () => new Response('', { status: 400 })) as typeof fetch
  await assert.rejects(pairMain('wrong', { home: h2, fetch: no, log: () => {} }), /pairing failed.*Get a new one at https:\/\/my\.remarkable\.com/s)
  assert.throws(() => readFileSync(tokenPath(h2)), /ENOENT/)
  await assert.rejects(pairMain(undefined, { home: h2, log: () => {}, ask: async () => '  ' }), UsageError)
})

test('pair, not in a terminal and with no --code, says to give one', () => {
  const r = spawnSync(process.execPath, [join(import.meta.dirname, 'remarkable.ts'), 'pair'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, HOME: home() } })
  assert.equal(r.status, 2)
  assert.match(r.stderr, /give the one-time code with --code <code>/)
})

/** The tablet's USB page as a fetch: answers, or doesn't. */
const usb = (answers: boolean): typeof fetch => (async () => {
  if (!answers) throw new Error('connect ECONNREFUSED')
  return Response.json([])
}) as typeof fetch

test('status: says what is set up and changes nothing', async () => {
  const h = home()
  const none = await statusLines({ home: h, fetch: usb(false), config: join(h, 'config.yml') })
  assert.match(none[0], /^cloud: +not paired.*freehand remarkable pair/)
  assert.match(none[1], /^desktop: +not found/)
  assert.match(none[2], /^usb: +no answer.*USB web interface/)
  assert.match(none[3], /will use the cable \(this computer is not paired\)/)
  assert.deepEqual(readdirSync(h), [], 'a status writes nothing')

  // Paired, with the desktop app's folder and a tablet on the cable.
  const fake = new FakeCloud()
  await pairMain('ABCD1234', { home: h, fetch: fake.fetch as typeof fetch, log: () => {} })
  const desktop = await desktopFolder()
  const place = join(h, 'Library/Containers/com.remarkable.desktop/Data/Library/Application Support/remarkable/desktop')
  mkdirSync(join(place, '..'), { recursive: true })
  renameSync(desktop, place)
  const before = readdirSync(h, { recursive: true }).sort()
  const all = await statusLines({ home: h, fetch: usb(true), config: join(h, 'config.yml') })
  assert.match(all[0], /^cloud: +paired on \d{4}-\d\d-\d\d/)
  assert.ok(!all.join('\n').includes('DEVICE-TOKEN-SECRET'))
  assert.match(all[1], /^desktop: +found at .*remarkable\/desktop \(5 documents and folders\)/)
  assert.match(all[2], /^usb: +the tablet answers at http:\/\/10\.11\.99\.1/)
  assert.match(all[3], /will use the cloud \(this computer is paired\)/)
  assert.deepEqual(readdirSync(h, { recursive: true }).sort(), before)

  // What settings.json says wins over being paired.
  const drive = join(h, 'rec')
  mkdirSync(join(drive, 'freehand'), { recursive: true })
  writeFileSync(join(drive, 'freehand/settings.json'), JSON.stringify({ freehand: 1, tablet: 'remarkable', remarkable: { send: 'usb' } }))
  writeFileSync(join(h, 'config.yml'), `drive: ${drive}\nsettings: freehand/settings.json\nnotebooks: [${place}]\n`)
  assert.match((await statusLines({ home: h, fetch: usb(false), config: join(h, 'config.yml') }))[3], /will use the cable \(settings\.json says so\)/)
})

test('status says what is wrong with a pairing file it can not read, without quoting it', async () => {
  const h = home()
  mkdirSync(join(h, '.freehand'))
  writeFileSync(tokenPath(h), 'DEVICE-TOKEN-SECRET not json')
  chmodSync(tokenPath(h), 0o600)
  const lines = await statusLines({ home: h, fetch: usb(false), config: join(h, 'none.yml') })
  assert.match(lines[0], /can't be read as a reMarkable pairing/)
  assert.ok(!lines.join('\n').includes('DEVICE-TOKEN-SECRET'))
})

test('the command is listed with its notes, and its own file says how to pair and what status shows', () => {
  assert.equal(COMMANDS.remarkable.group, 'device')
  const notes = help('remarkable')
  assert.match(notes, /freehand remarkable pair \[--code/)
  assert.match(notes, /never printed/)
  assert.match(notes, /https:\/\/my\.remarkable\.com\/device\/desktop\/connect/)
})
