import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pictureSources, rewritePictures } from './images.ts'

test('every <img> a piece of HTML loads is found, in a table as in a paragraph', () => {
  const html = `<table><tr><td><img src="http://192.168.1.1/a.png" alt="x"></td><td><IMG SRC='/b.png'></td></tr></table>
    <img srcset="https://example.com/c.png 2x, https://example.com/d.png 1x"><img alt="none">`
  assert.deepEqual(pictureSources(html), ['http://192.168.1.1/a.png', '/b.png', 'https://example.com/c.png'])
})

test('a picture is rewritten to the address chosen, or left out; nothing else in the HTML may load', () => {
  const html = `<p>hi</p><img src="http://10.0.0.1/a.png" srcset="http://10.0.0.1/a2.png 2x" alt="a &amp; b" onerror="x()">
    <picture><source srcset="http://10.0.0.1/s.png"><img src="https://example.com/p.png"></picture>
    <video src="http://10.0.0.1/v.mp4" poster="http://10.0.0.1/p.png"></video><iframe src="file:///etc/passwd"></iframe>
    <div style="background: url(http://10.0.0.1/bg.png)">x</div><div style="color: red">y</div>`
  const out = rewritePictures(html, (src) => (src === 'https://example.com/p.png' ? 'assets/p.png' : null))
  assert.ok(!/10\.0\.0\.1|etc\/passwd|onerror|<source|<video|<iframe/.test(out), out)
  assert.match(out, /<img src="assets\/p\.png">/)
  assert.match(out, /<div style="color: red">y<\/div>/)
  assert.match(out, /<div>x<\/div>/, 'a style that names an address goes')
  assert.equal(rewritePictures('<img src="a.png" alt="a &amp; b">', (s) => s), '<img src="a.png" alt="a &amp; b">')
})

test('taking an element out leaves no other behind', () => {
  const seen: string[] = []
  const out = rewritePictures('<ifr<iframe>ame src="http://192.168.1.1/">x<im<video>g src="http://10.0.0.1/a.png">', (src) => { seen.push(src); return null })
  assert.doesNotMatch(out, /<(iframe|img|video)/i)
  assert.deepEqual(seen, ['http://10.0.0.1/a.png'])
})

test('a kept picture is changed once', () => {
  let calls = 0
  const out = rewritePictures('<p><img src="https://example.org/a.png" alt="A"></p>', () => { calls++; return 'a.png' })
  assert.equal(out, '<p><img src="a.png" alt="A"></p>')
  assert.equal(calls, 1)
})
