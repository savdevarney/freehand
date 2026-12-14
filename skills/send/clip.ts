#!/usr/bin/env node
/**
 * freehand-clip: a web article in, clean markdown out, ready for render.ts.
 *
 *   node skills/send/clip.ts <url> --out <dir> [--html <saved page.html>] [--date YYYY-MM-DD]
 *
 * 1. Loads the page in Chromium with Ghostery's ad blocker (EasyList and friends), so ads,
 *    trackers, cookie banners and pop-ups never load. If the filter lists can't be fetched (a
 *    locked-down network), it carries on without them: step 2 still strips the clutter.
 *    With --html, reads a page you saved from your own browser instead (a paywalled site you
 *    subscribe to, read signed in), and fetches nothing but its images.
 * 2. Pulls out the article with Defuddle (the engine of the Obsidian Web Clipper): the body as
 *    markdown, plus title, author, site, date and lead image.
 * 3. Saves the images beside the markdown (assets/), so the PDF never depends on the web, and
 *    drops tracking pixels and icons. That holds for pictures in the page's raw HTML (a table, say)
 *    as for markdown ones: an address left in what it writes would load when the PDF is made. Links stay as links: render.ts keeps them tappable.
 * 4. Writes <out>/<slug>.md with a citation header, <out>/page.png (the page as a reader saw it,
 *    for an agent to check the extraction against), and prints a JSON summary.
 *
 * It never works around a paywall or a bot check: it keeps what the page shows its reader. A page
 * that ends in a subscribe box is reported as `looks_truncated`, and a site that answers with an
 * error or a captcha is reported as `blocked` (exit 3), so the agent asks for the page saved from
 * the person's own browser.
 *
 * The page loads in Chromium with its sandbox on, and may not ask for anything on your own network
 * (localhost, a private address) unless the address you gave is there yourself. If the sandbox
 * can't start on this computer, FREEHAND_CHROMIUM_SANDBOX=off loads without it: only for pages you trust.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve, extname, dirname } from 'node:path'
import { createHash } from 'node:crypto'
import { parseHTML } from 'linkedom'
import { Defuddle } from 'defuddle/node'
import { PlaywrightBlocker } from '@ghostery/adblocker-playwright'
import type { Browser } from 'playwright'
import { scriptArgs } from '../../src/command.ts'
import { CHROMIUM_MISSING, chromiumIsMissing, launchChromium } from '../../cli/chromium.ts'
import { privateHost } from '../../src/hosts.ts'
import { isData, pictureSources, rewritePictures } from '../../src/images.ts'

const given = scriptArgs('clip', import.meta.url, { valued: ['--out', '--html', '--date'] })
const opt = given.opt
const url = given.rest[0]
const outDir = resolve(opt('--out') ?? '.')
const savedHtml = opt('--html')
const date = opt('--date') ?? new Intl.DateTimeFormat('en-CA').format(new Date()) // today here, not in UTC
if (!url || !/^https?:\/\//.test(url)) {
  console.error('usage: node skills/send/clip.ts <url> --out <dir> [--html <saved page.html>] [--date YYYY-MM-DD]')
  process.exit(2)
}
mkdirSync(join(outDir, 'assets'), { recursive: true })

/** The ad blocker, its engine cached on disk so it works offline once fetched. */
async function blocker(): Promise<PlaywrightBlocker | null> {
  const cache = join(homedir(), '.cache', 'freehand', 'adblocker.bin')
  try {
    mkdirSync(dirname(cache), { recursive: true })
    return await Promise.race([
      PlaywrightBlocker.fromPrebuiltFull(fetch, {
        path: cache,
        read: async (p: string) => readFileSync(p),
        write: async (p: string, buf: Uint8Array) => writeFileSync(p, buf),
      }),
      new Promise<null>((r) => setTimeout(() => r(null), 15000)),
    ])
  } catch {
    return null
  }
}

const hostOf = (address: string): string => { try { return new URL(address).hostname } catch { return '' } }
/** The person may clip a page on their own network by naming it. Only then may anything there be asked for. */
const ownNetwork = !savedHtml && privateHost(hostOf(url))

let browser: Browser
try { browser = await launchChromium() } catch (e) {
  if (!chromiumIsMissing(e)) throw e
  console.error(CHROMIUM_MISSING)
  process.exit(1)
}
const notes: string[] = []
try {
  // A saved page is read as it was saved: its scripts never run, and nothing is fetched but its pictures.
  const tab = await browser.newPage({ viewport: { width: 1100, height: 1400 }, deviceScaleFactor: 1, javaScriptEnabled: !savedHtml })
  const ads = savedHtml ? null : await blocker()
  if (ads) await ads.enableBlockingInPage(tab)
  else if (!savedHtml) notes.push('ad blocker unavailable (filter lists not reachable): relied on Defuddle alone')

  if (savedHtml) {
    await tab.route('**/*', (route) => (route.request().resourceType() === 'image' && !privateHost(hostOf(route.request().url())) ? route.continue() : route.abort()))
    await tab.setContent(readFileSync(savedHtml, 'utf8'), { waitUntil: 'load', timeout: 60000 })
  } else {
    // After the ad blocker, so this is asked first: a page on the web gets nothing from this computer's own network.
    if (!ownNetwork) await tab.route('**/*', (route) => (privateHost(hostOf(route.request().url())) ? route.abort() : route.fallback()))
    const res = await tab.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 })
    if (!ownNetwork && privateHost(hostOf(tab.url()))) throw new Error(`${url} sent the browser to ${tab.url()}, an address on your own network: not clipped`)
    const status = res ? res.status() : 0
    const challenge = /captcha-delivery|geo\.captcha|cf-chl|challenge-platform|perimeterx|px-captcha/i.test(await tab.content())
    if (status >= 400 || challenge) {
      // A bot wall (DataDome, Cloudflare, PerimeterX...). Never try to get past one: say so, and
      // let the person send the page from their own browser instead (--html).
      console.log(JSON.stringify({ blocked: true, url, status, reason: challenge ? 'the site showed a bot check (captcha)' : `the site answered ${status}`,
        next: 'save the page from your own browser (HTML only) and clip it with --html' }))
      process.exitCode = 3
      await browser.close()
      process.exit()
    }
    await tab.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => undefined)
    // Scroll through once so lazy images load.
    await tab.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += 800) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 120)) }
      window.scrollTo(0, 0)
    })
    await tab.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => undefined)
  }
  const finalUrl = savedHtml ? url : tab.url()
  writeFileSync(join(outDir, 'page.png'), await tab.screenshot({ fullPage: false }))
  const html = await tab.content()

  const { document } = parseHTML(html)
  const article = await Defuddle(document as unknown as Document, finalUrl, { markdown: true })
  let md = article.content || ''

  // Images: save each one beside the markdown; drop pixels and icons. The markdown's pictures and the
  // ones in raw HTML (Defuddle keeps a complex table as HTML) are saved alike, and no address the page
  // names is left in what is written: nothing in the PDF may load from the web or from this network.
  const seen = new Map<string, string | null>() // null: a pixel or icon, dropped
  const failed = new Set<string>() // couldn't download: kept as a visible placeholder
  const resolved = (s: string): string | null => { try { return new URL(s, finalUrl).href } catch { return null } }
  const mdImage = /!\[([^\]]*)\]\((\S+?)(?:\s+"[^"]*")?\)/g
  const wanted = [...[...md.matchAll(mdImage)].map((m) => m[2]), ...pictureSources(md)]
  for (const address of wanted) {
    const src = resolved(address)
    if (!src || seen.has(src) || failed.has(src) || isData(src)) continue
    if (!/^https?:/.test(src) || (!ownNetwork && privateHost(hostOf(src)))) { failed.add(src); continue }
    try {
      const res = await tab.request.get(src, { timeout: 30000 })
      if (!res.ok()) { failed.add(src); continue }
      const body = await res.body()
      if (body.length < 2048) { seen.set(src, null); continue } // a tracking pixel or an icon
      const type = res.headers()['content-type'] || ''
      const ext = /png/.test(type) ? '.png' : /webp/.test(type) ? '.webp' : /gif/.test(type) ? '.gif' : /svg/.test(type) ? '.svg' : /avif/.test(type) ? '.avif' : extname(new URL(src).pathname).slice(0, 6) || '.jpg'
      const name = `assets/${createHash('sha1').update(src).digest('hex').slice(0, 12)}${ext}`
      writeFileSync(join(outDir, name), body)
      seen.set(src, name)
    } catch {
      failed.add(src)
    }
  }
  md = md.replace(mdImage, (all, alt: string, s: string) => {
    if (isData(s)) return all
    const src = resolved(s)
    if (!src || failed.has(src)) return `*[A picture that couldn't be downloaded${alt ? `: ${alt}` : ''}. ${src ?? s}]*`
    const local = seen.get(src)
    return local === undefined ? all : local === null ? '' : `![${alt}](${local})`
  })
  // Raw HTML: a picture is the saved copy, or left out. Nothing else in it loads.
  md = rewritePictures(md, (s) => {
    if (isData(s)) return s
    const src = resolved(s)
    return src ? seen.get(src) ?? null : null
  })
  const dropped = [...seen.values()].filter((v) => v === null).length
  if (dropped) notes.push(`${dropped} tiny image(s) dropped (pixels, icons)`)
  if (failed.size) notes.push(`${failed.size} image(s) couldn't be downloaded (left as a placeholder): ${[...new Set([...failed].map((u) => new URL(u).hostname))].join(', ')}`)

  // A paywall or sign-up wall usually leaves a short body ending in a pitch.
  const words = md.split(/\s+/).filter(Boolean).length
  const tail = md.slice(-600).toLowerCase()
  const looksTruncated = words < 350 || /subscribe|create a free account|log in to continue|already a subscriber|sign up to read/.test(tail)

  const title = (article.title || new URL(finalUrl).hostname).trim()
  const site = (article.site || new URL(finalUrl).hostname.replace(/^www\./, '')).trim()
  const byline = [article.author, site, article.published?.slice(0, 10)].filter(Boolean).join(' · ')
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'article'
  const header = [
    '---',
    `title: ${JSON.stringify(title)}`,
    `author: ${JSON.stringify(article.author || '')}`,
    `site: ${JSON.stringify(site)}`,
    `published: ${JSON.stringify(article.published || '')}`,
    `url: ${JSON.stringify(finalUrl)}`,
    `clipped: ${date}`,
    '---',
    '',
    `# ${title}`,
    '',
    `*${byline}*  `,
    `<${finalUrl}> · clipped ${date}`,
    '',
  ].join('\n')
  const body = md.replace(new RegExp(`^#\\s+${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\n`), '') // Defuddle may repeat the title
  writeFileSync(join(outDir, `${slug}.md`), `${header}\n${body.trim()}\n`)

  console.log(JSON.stringify({
    markdown: join(outDir, `${slug}.md`), screenshot: join(outDir, 'page.png'), title, author: article.author || null,
    site, published: article.published || null, url: finalUrl, words, images: [...seen.values()].filter(Boolean).length,
    looks_truncated: looksTruncated, notes,
  }))
} finally {
  await browser.close()
}
