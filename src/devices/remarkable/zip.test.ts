import { test } from 'node:test'
import assert from 'node:assert/strict'
import { zip } from './fixtures/make.ts'
import { unzip } from './zip.ts'

const text = (b: Uint8Array | undefined): string => new TextDecoder().decode(b)

test('a zip is read whether its files are deflated or only stored', () => {
  for (const deflate of [true, false]) {
    const files = unzip(zip({ 'a.txt': 'hello hello hello hello', 'folder/b.txt': 'second' }, deflate))
    assert.deepEqual([...files.keys()], ['a.txt', 'folder/b.txt'])
    assert.equal(text(files.get('a.txt')), 'hello hello hello hello')
    assert.equal(text(files.get('folder/b.txt')), 'second')
  }
})

test('a file that is not a zip, or is cut short, is an error that says so', () => {
  assert.throws(() => unzip(new TextEncoder().encode('just some text')), /not a zip/)
  const whole = zip({ 'a.txt': 'hello' })
  assert.throws(() => unzip(whole.subarray(0, whole.length - 30)), /not a zip|damaged/)
})

test('a way of packing this does not know is refused by name', () => {
  const bytes = zip({ 'a.txt': 'hello' }, false)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let at = 0; at + 4 < bytes.length; at++) if (view.getUint32(at, true) === 0x02014b50) view.setUint16(at + 10, 99, true) // the central entry's method
  assert.throws(() => unzip(bytes), /way of packing.*99/)
})
