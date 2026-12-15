/**
 * Reads a zip file, which is what an `.rmdoc` is (the USB web page and reMarkable's cloud give a
 * document that way). Only what that needs: stored and deflated entries, found through the
 * central directory at the end. No zip64, no encryption, no writing.
 */
import { inflateRawSync } from 'node:zlib'

/** The most one entry may unpack to, so a damaged or hostile file can't fill the memory. */
const LIMIT = 512 * 1024 * 1024

/** The files in a zip, by the path they are stored under. A folder entry is left out. */
export function unzip(file: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength)
  let end = -1
  for (let at = file.length - 22; at >= Math.max(0, file.length - 22 - 0xffff); at--) {
    if (view.getUint32(at, true) === 0x06054b50) { end = at; break }
  }
  if (end < 0) throw new Error("not a zip file (it has no list of its files at the end)")
  const count = view.getUint16(end + 10, true)
  let at = view.getUint32(end + 16, true)
  if (count === 0xffff || at === 0xffffffff) throw new Error("a zip file this can't read (zip64)")
  const out = new Map<string, Uint8Array>()
  for (let n = 0; n < count; n++) {
    if (at + 46 > file.length || view.getUint32(at, true) !== 0x02014b50) throw new Error('a damaged zip file')
    const flags = view.getUint16(at + 8, true), method = view.getUint16(at + 10, true)
    const size = view.getUint32(at + 20, true), unpacked = view.getUint32(at + 24, true)
    const nameLength = view.getUint16(at + 28, true), extraLength = view.getUint16(at + 30, true), commentLength = view.getUint16(at + 32, true)
    const local = view.getUint32(at + 42, true)
    const name = new TextDecoder().decode(file.subarray(at + 46, at + 46 + nameLength))
    at += 46 + nameLength + extraLength + commentLength
    if (name.endsWith('/')) continue
    if (flags & 1) throw new Error("a zip file with encrypted files, which this can't read")
    if (local + 30 > file.length || view.getUint32(local, true) !== 0x04034b50) throw new Error('a damaged zip file')
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
    if (start + size > file.length) throw new Error('a damaged zip file')
    const packed = file.subarray(start, start + size)
    if (method === 0) out.set(name, packed)
    else if (method === 8) {
      if (unpacked > LIMIT) throw new Error(`a zip file with a file too big to unpack (${name})`)
      out.set(name, new Uint8Array(inflateRawSync(packed, { maxOutputLength: LIMIT })))
    } else throw new Error(`a zip file with a way of packing this can't read (${method})`)
  }
  return out
}
