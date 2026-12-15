import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cloudFromPairing, pair, readPairing, tokenPath } from './token.ts'

const home = (): string => mkdtempSync(join(tmpdir(), 'freehand-rm-'))
const answering = (status: number, body: string): typeof fetch => (async () => new Response(body, { status })) as typeof fetch

test('the token lives in ~/.freehand/remarkable.json', () => {
  assert.equal(tokenPath('/home/x'), '/home/x/.freehand/remarkable.json')
})

test('pairing saves the device token with mode 0600 in a private folder, and returns where, not what', async () => {
  const h = home()
  const file = tokenPath(h)
  const returned = await pair('one-time', { file, fetch: answering(200, 'SECRET-DEVICE-TOKEN'), now: () => new Date('2026-12-14T10:00:00Z') })
  assert.equal(returned, file)
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.equal(statSync(join(h, '.freehand')).mode & 0o077, 0, 'the folder is nobody else\'s')
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { deviceToken: 'SECRET-DEVICE-TOKEN', pairedAt: '2026-12-14T10:00:00.000Z' })
  assert.deepEqual(readPairing(file), { deviceToken: 'SECRET-DEVICE-TOKEN', pairedAt: '2026-12-14T10:00:00.000Z' })
  assert.deepEqual(readdirSync(join(h, '.freehand')), ['remarkable.json'], 'no temporary file is left')
})

test('pairing again replaces the file and keeps it 0600', async () => {
  const file = tokenPath(home())
  await pair('a', { file, fetch: answering(200, 'FIRST') })
  writeFileSync(file, 'x', { mode: 0o644 }) // loosened by hand
  await pair('b', { file, fetch: answering(200, 'SECOND') })
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.equal(readPairing(file)?.deviceToken, 'SECOND')
})

test('a failed pairing writes nothing, and its error holds neither the code nor the answer', async () => {
  const h = home()
  const file = tokenPath(h)
  await assert.rejects(pair('CODE-12345', { file, fetch: answering(400, 'SECRET-IN-ANSWER') }), (e: Error) => !/CODE-12345|SECRET-IN-ANSWER/.test(e.message) && /HTTP 400/.test(e.message))
  assert.deepEqual(readdirSync(h), [])
})

test('no pairing is null; a damaged file is refused without quoting it; the cloud client needs a pairing', () => {
  const h = home()
  const file = tokenPath(h)
  assert.equal(readPairing(file), null)
  assert.throws(() => cloudFromPairing({ file }), /not paired/)
  mkdirSync(join(h, '.freehand'))
  writeFileSync(file, 'eyJSECRETTOKEN not json', { mode: 0o600 })
  assert.throws(() => readPairing(file), (e: Error) => /can't be read/.test(e.message) && !e.message.includes('SECRETTOKEN'))
  writeFileSync(file, '{"deviceToken":""}', { mode: 0o600 })
  assert.throws(() => readPairing(file), /no device token/)
})

test('~/.rmapi is never read: with only that file in the home, there is no pairing', () => {
  const h = home()
  writeFileSync(join(h, '.rmapi'), JSON.stringify({ devicetoken: 'RMAPI-TOKEN' }))
  assert.equal(readPairing(tokenPath(h)), null)
})

test('a client made from a saved pairing carries the token without showing it', async () => {
  const file = tokenPath(home())
  await pair('c', { file, fetch: answering(200, 'SAVED-TOKEN') })
  const cloud = cloudFromPairing({ file, fetch: (async () => new Response('nope', { status: 401 })) as typeof fetch, sleep: async () => {} })
  await assert.rejects(cloud.listDocuments(), (e: Error) => !e.message.includes('SAVED-TOKEN') && /pair again/.test(e.message))
})
