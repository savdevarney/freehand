/**
 * A host on this computer or its own network: localhost, a private or link-local address, a
 * .local or .internal name. A page out on the web has no business asking for one, and what
 * answers there (a router, a cloud machine's own settings address) is not for a web page to reach.
 * It goes by the name as written, so it does not catch a public name that points at a private address.
 */
export function privateHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
  return h === 'localhost' || /\.(localhost|local|internal)$/.test(h)
    || /^(0|10|127)\.\d+\.\d+\.\d+$/.test(h) || /^169\.254\.\d+\.\d+$/.test(h) || /^192\.168\.\d+\.\d+$/.test(h) || /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(h)
    || h === '::' || h === '::1' || /^::ffff:/.test(h) || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe[89ab][0-9a-f]:/.test(h)
}
