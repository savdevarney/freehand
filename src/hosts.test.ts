import { test } from 'node:test'
import assert from 'node:assert/strict'
import { privateHost } from './hosts.ts'

test("addresses on this computer or its own network are told from the web's", () => {
  for (const h of ['localhost', 'LOCALHOST', 'app.localhost', 'printer.local', 'metadata.google.internal', '127.0.0.1', '127.1.2.3', '10.0.0.5', '192.168.1.23',
    '172.16.0.1', '172.31.255.255', '169.254.169.254', '0.0.0.0', '[::1]', '::1', '[fd12:3456::1]', 'fe80::1', '::ffff:127.0.0.1', 'localhost.']) {
    assert.ok(privateHost(h), h)
  }
  for (const h of ['example.com', 'freehand.sh', '8.8.8.8', '172.15.0.1', '172.32.0.1', '192.169.1.1', '11.0.0.1', '100.example.com', '10.example.com', 'local', 'internal.example.com',
    '[2606:4700::1111]', 'fc.example.com', '']) {
    assert.ok(!privateHost(h), h)
  }
})
