/**
 * Builds small reMarkable documents for the tests: the files of one document in xochitl's
 * layout, from `.rm` pages that are samples, and a zip of them (an `.rmdoc`).
 */
import { crc32, deflateRawSync } from 'node:zlib'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** A sample `.rm` page from this folder. */
export const sample = (name: string): Uint8Array => readFileSync(join(import.meta.dirname, name))

/** A `.rm` header, then nothing: a page that says its version and has no ink. */
export function emptyPage(version: number): Uint8Array {
  return new TextEncoder().encode(`reMarkable .lines file, version=${version}`.padEnd(43, ' '))
}

/** A zip of the files, each deflated or stored. */
export function zip(entries: Record<string, Uint8Array | string>, deflate = true): Uint8Array {
  const parts: Buffer[] = [], central: Buffer[] = []
  let offset = 0
  for (const [name, value] of Object.entries(entries)) {
    const data = typeof value === 'string' ? Buffer.from(value) : Buffer.from(value)
    const packed = deflate ? deflateRawSync(data) : data
    const label = Buffer.from(name)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(deflate ? 8 : 0, 8)
    local.writeUInt32LE(crc32(data), 14)
    local.writeUInt32LE(packed.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(label.length, 26)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0)
    entry.writeUInt16LE(20, 4)
    entry.writeUInt16LE(20, 6)
    entry.writeUInt16LE(deflate ? 8 : 0, 10)
    entry.writeUInt32LE(crc32(data), 16)
    entry.writeUInt32LE(packed.length, 20)
    entry.writeUInt32LE(data.length, 24)
    entry.writeUInt16LE(label.length, 28)
    entry.writeUInt32LE(offset, 42)
    parts.push(local, label, packed)
    central.push(entry, label)
    offset += 30 + label.length + packed.length
  }
  const directory = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(Object.keys(entries).length, 8)
  end.writeUInt16LE(Object.keys(entries).length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...parts, directory, end])
}

/** A document's `.metadata`. */
export const metadata = (name: string, extra: Record<string, unknown> = {}): string =>
  JSON.stringify({ visibleName: name, parent: '', type: 'DocumentType', lastModified: '1765700000000', version: 1, ...extra })
