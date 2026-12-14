/**
 * Runs the built script (dist/Code.js, exactly what gets pasted) against a fake Google: Drive,
 * Docs and the rest, in memory. Checks the parts that would be slow to debug in the Apps Script
 * editor: what a tag triggers, what gets written where, and what the tag says afterwards.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createContext, runInContext } from 'node:vm'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const code = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'dist', 'Code.js'), 'utf8')
const TODAY = '2026-11-30'

interface Node { id: string; name: string; parent: string | null; folder: boolean; trashed: boolean;
  description: string; content: string; created: number; updated: number; mime: string }

interface FakeArtifact { id: number; name: string; created_at: string; expired?: boolean; files: Record<string, string>; deleted?: boolean; repo?: string; fork?: boolean; noRun?: boolean }

function google(opts: { now?: number; github?: number; artifacts?: FakeArtifact[]; deleteCode?: number; denied?: string[]; auth?: string[] } = {}) {
  let n = 0
  const nodes = new Map<string, Node>()
  const props = new Map<string, string>()
  const now = opts.now ?? Date.parse('2026-11-30T12:00:00Z')
  const log: string[] = []
  const watched: { name: string; parent: string; modifiedTime: string }[] = []
  const dispatches: string[] = []
  const posts: { url: string; headers: Record<string, string>; body: { text: string; changed: string[] } }[] = []
  const docs = new Map<string, { images: { w: number; h: number; alt: string }[]; paragraphs: number; headings?: string[]; laidOut?: Record<string, unknown> }>()

  const add = (name: string, parent: string | null, extra: Partial<Node> = {}): Node => {
    const node: Node = { id: `id${++n}`, name, parent, folder: false, trashed: false, description: '', content: '',
      created: now, updated: now, mime: 'text/plain', ...extra }
    nodes.set(node.id, node)
    return node
  }
  const all = (pred: (x: Node) => boolean) => [...nodes.values()].filter(pred)
  const live = (pred: (x: Node) => boolean) => all((x) => !x.trashed && pred(x))
  const iter = <T>(items: T[]) => { let i = 0; return { hasNext: () => i < items.length, next: () => items[i++] } }
  const blob = (content: string, name = '') => ({
    content, name,
    getBytes: () => [...Buffer.from(content, 'latin1')],
    getDataAsString: () => content,
    getName() { return this.name },
    setName(nm: string) { this.name = nm; return this },
    setContentType() { return this },
  })
  type Blob = ReturnType<typeof blob>

  const fileApi = (node: Node): Record<string, unknown> => ({
    getId: () => node.id,
    getName: () => node.name,
    getParents: () => iter(node.parent ? [folderApi(nodes.get(node.parent)!)] : []),
    getDescription: () => node.description,
    setDescription: (d: string) => { node.description = d; node.updated = now + 1 },
    getBlob: () => blob(node.content, node.name),
    getDateCreated: () => new Date(node.created),
    getLastUpdated: () => new Date(node.updated),
    setTrashed: (t: boolean) => { node.trashed = t },
    isTrashed: () => node.trashed,
    makeCopy: (name: string, folder: { getId(): string }) => {
      const copy = add(name, folder.getId(), { mime: node.mime, content: node.content })
      const d = docs.get(node.id)
      if (d) docs.set(copy.id, { images: d.images.map((i) => ({ ...i })), paragraphs: d.paragraphs, headings: d.headings })
      return fileApi(copy)
    },
    getAs: (mime: string) => {
      assert.equal(mime, 'application/pdf')
      const d = docs.get(node.id)
      const pages = 3 + (d?.laidOut?.done ? 1 : 0)
      return blob('%PDF /Type /Pages ' + '<< /Type /Page >> '.repeat(pages), node.name + '.pdf')
    },
  })
  const folderApi = (node: Node): Record<string, unknown> => ({
    getId: () => node.id,
    getFiles: () => iter(live((x) => x.parent === node.id && !x.folder).map(fileApi)),
    // Like DriveApp, the by-name lookups include files and folders in the trash.
    getFilesByName: (nm: string) => iter(all((x) => x.parent === node.id && !x.folder && x.name === nm).map(fileApi)),
    getFoldersByName: (nm: string) => iter(all((x) => x.parent === node.id && x.folder && x.name === nm).map(folderApi)),
    isTrashed: () => node.trashed,
    getFolders: () => iter(live((x) => x.parent === node.id && x.folder).map(folderApi)),
    getName: () => node.name,
    // The one search the script makes: files in this folder whose name holds some words.
    searchFiles: (q: string) => {
      const m = /^title contains '((?:[^'\\]|\\.)*)' and trashed = false$/.exec(q)
      assert.ok(m, `a search the pretend Drive knows: ${q}`)
      const words = m[1].replace(/\\(.)/g, '$1')
      return iter(live((x) => x.parent === node.id && !x.folder && x.name.includes(words)).map(fileApi))
    },
    createFolder: (nm: string) => folderApi(add(nm, node.id, { folder: true })),
    createFile: (a: string | Blob, content?: string, mime?: string) => {
      const f = typeof a === 'string' ? add(a, node.id, { content: content ?? '', mime: mime ?? 'text/plain' })
        : add(a.name, node.id, { content: a.content, mime: 'application/pdf' })
      return fileApi(f)
    },
  })

  const docApi = (id: string) => {
    const d = docs.get(id)
    assert.ok(d, 'not a Doc')
    const laid: Record<string, unknown> = (d.laidOut = { lineSpacing: [] as number[], appended: [] as string[], room: [] as string[] })
    const chain = new Proxy({}, { get: (_t, prop) => (...args: unknown[]) => {
      if (prop === 'setPageWidth') laid.pageWidth = args[0]
      if (prop === 'setMarginRight') laid.marginRight = args[0]
      if (prop === 'setMarginLeft') laid.marginLeft = args[0]
      return chain
    } })
    const body = new Proxy({}, { get: (_t, prop) => {
      if (prop === 'getImages') return () => d.images.map((img) => ({
        getWidth: () => img.w, getHeight: () => img.h, getAltTitle: () => img.alt,
        setWidth(w: number) { img.w = w; return this }, setHeight(h: number) { img.h = h; return this },
      }))
      if (prop === 'getParagraphs') return () => Array.from({ length: d.headings?.length ?? d.paragraphs }, (_, i) => ({
        setLineSpacing: (x: number) => { (laid.lineSpacing as number[]).push(x) },
        getHeading: () => (d.headings?.[i] || 'NORMAL').replace(/^$/, 'NORMAL'),
        getText: () => (d.headings?.[i] === '' ? ' ' : 'words'),
        setSpacingBefore: (x: number) => { (laid.room as string[]).push(`before ${i}: ${x}`) },
        setSpacingAfter: (x: number) => { (laid.room as string[]).push(`after ${i}: ${x}`) },
      }))
      if (prop === 'appendPageBreak') return () => { laid.done = true }
      if (prop === 'appendParagraph') return (t: string) => { (laid.appended as string[]).push(t); return chain }
      return (...args: unknown[]) => { (chain as Record<string, (...a: unknown[]) => unknown>)[String(prop)](...args); return body }
    } })
    return {
      getBody: () => body,
      getFooter: () => null,
      addFooter: () => ({ clear: () => undefined, appendParagraph: (t: string) => { laid.footer = t; return chain } }),
      saveAndClose: () => undefined,
    }
  }

  const g = {
    console: { log: (s: string) => log.push(s) },
    DriveApp: {
      getFolderById: (id: string) => { const x = nodes.get(id); assert.ok(x?.folder, `no folder ${id}`); return folderApi(x) },
      getFileById: (id: string) => { const x = nodes.get(id); assert.ok(x, `no file ${id}`); return fileApi(x) },
    },
    DocumentApp: { openById: docApi, ParagraphHeading: { TITLE: 'TITLE', SUBTITLE: 'SUBTITLE', HEADING1: 'H1', HEADING2: 'H2', HEADING3: 'H3', HEADING4: 'H4', HEADING5: 'H5', HEADING6: 'H6', NORMAL: 'NORMAL' } },
    Drive: { Files: {
      list: (a: { q: string }) => {
        const watch = /'([^']+)' in parents and trashed = false and modifiedTime > '([^']+)'/.exec(a.q)
        if (watch) return { files: watched.filter((f) => f.parent === watch[1] && Date.parse(f.modifiedTime) > Date.parse(watch[2])) }
        return { files: live((x) => x.mime === 'application/vnd.google-apps.document' && /freehand/i.test(x.description + x.name))
          .map((x) => ({ id: x.id, name: x.name, description: x.description, modifiedTime: new Date(x.updated).toISOString() })) }
      },
      update: (_r: unknown, id: string, b: Blob) => { const x = nodes.get(id)!; x.content = b.content; log.push(`update ${x.name}`) },
    } },
    Docs: { Documents: { get: () => ({ revisionId: 'REV0123456789xyz' }) } },
    UrlFetchApp: { fetch: (url: string, o: { method?: string; headers?: Record<string, string>; followRedirects?: boolean; payload?: string } = {}) => {
      if (url.startsWith('https://hooks.example/')) {
        posts.push({ url, headers: JSON.parse(JSON.stringify(o.headers || {})) as Record<string, string>, body: JSON.parse(o.payload || '{}') })
        return { getResponseCode: () => opts.github ?? 202, getContentText: () => 'refused' }
      }
      const art = /\/actions\/artifacts(?:\/(\d+)(\/zip)?)?(\?|$)/.exec(url)
      if (art) {
        assert.ok(o.headers?.Authorization, 'GitHub calls carry the token')
        const repo = /\/repos\/([^/]+\/[^/]+)\//.exec(url)![1]
        opts.auth?.push(`${repo} ${o.headers!.Authorization}`)
        if (opts.denied?.includes(repo)) return { getResponseCode: () => 403, getContentText: () => '{}' }
        const list = (opts.artifacts || []).filter((a) => !a.repo || a.repo === repo)
        if (!art[1]) return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ artifacts: list.filter((a) => !a.deleted).map((a) => ({ id: a.id, name: a.name, created_at: a.created_at, expired: !!a.expired, ...(a.noRun ? {} : { workflow_run: { id: a.id * 10, repository_id: 100, head_repository_id: a.fork ? 200 : 100, head_branch: 'main', head_sha: 'abc1234' } }) })) }) }
        const a = list.find((x) => x.id === Number(art[1]))!
        if (art[2]) {
          assert.equal(o.followRedirects, false, 'the redirect is followed by hand, without the token')
          return { getResponseCode: () => 302, getAllHeaders: () => ({ Location: `https://storage.example/${a.id}` }) }
        }
        assert.equal(o.method, 'delete')
        if (opts.deleteCode) return { getResponseCode: () => opts.deleteCode }
        a.deleted = true
        return { getResponseCode: () => 204 }
      }
      if (url.startsWith('https://storage.example/')) {
        assert.ok(!o.headers?.Authorization, 'storage never sees the GitHub token')
        const a = (opts.artifacts || []).find((x) => x.id === Number(url.split('/').pop()))!
        return { getResponseCode: () => 200, getBlob: () => blob(JSON.stringify(a.files), 'zip') }
      }
      if (url.startsWith('https://api.github.com/')) {
        dispatches.push(url)
        return { getResponseCode: () => opts.github ?? 204, getContentText: () => 'nope' }
      }
      return { getResponseCode: () => 200,
        getContentText: () => '# **Title**\n\n**![][image1]**\n\nWords.\n\n[image1]: <data:image/png;base64,AAAA>\n' }
    } },
    Utilities: {
      formatDate: (_d: Date, zone: string) => { zones.push(zone); return TODAY },
      computeDigest: () => [0, 255, -1],
      newBlob: (bytes: number[]) => ({ getDataAsString: () => Buffer.from(bytes).toString('latin1') }),
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      unzip: (z: Blob) => Object.entries(JSON.parse(z.content) as Record<string, string>).map(([nm, c]) => blob(c, nm)),
    },
    Session: { getScriptTimeZone: () => 'America/Los_Angeles' },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (k: string) => props.get(k) ?? null, setProperty: (k: string, v: string) => { props.set(k, v) },
      deleteProperty: (k: string) => { props.delete(k) } }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => undefined }) },
    ScriptApp: { getProjectTriggers: () => [], deleteTrigger: () => undefined, getOAuthToken: () => 't',
      newTrigger: () => ({ timeBased: () => ({ everyMinutes: () => ({ create: () => undefined }) }) }) },
    CardService: new Proxy({}, { get: (_t, prop) => {
      if (prop === 'TextButtonStyle') return { FILLED: 'FILLED' }
      if (prop === 'SelectionInputType') return { DROPDOWN: 'DROPDOWN' }
      const built: string[] = []
      const chain: unknown = new Proxy(() => chain, { get: (_x, m) => m === 'build' ? () => ({ built, kind: String(prop) }) : (...a: unknown[]) => { const said = `${String(m)}(${a.map((v) => typeof v === 'string' ? v : '').join(',')})`; built.push(said); cards.push(said); return chain } })
      return () => chain
    } }),
    Date: class extends Date { constructor(...a: (number | string)[]) { super(a.length ? a[0] : now) } static now() { return now } },
  }

  const zones: string[] = [] // every time zone a date was written in
  const cards: string[] = [] // every call made on any card widget, in order
  // Drive layout: freehand/{settings.json, sent/, inbox/}, Supernote/Document/{proofs, study}
  const freehand = add('freehand', null, { folder: true })
  const documents = add('Document', null, { folder: true })
  const proofs = add('proofs', documents.id, { folder: true })
  const study = add('study', documents.id, { folder: true })
  const sent = add('sent', freehand.id, { folder: true })
  add('settings.json', freehand.id, { content: JSON.stringify({ freehand: 1, tablet: 'supernote',
    documents: { folderId: documents.id }, proofs: { folderId: proofs.id }, copies: { folderId: study.id }, sent: { folderId: sent.id } }) })
  props.set('FREEHAND_FOLDER_ID', freehand.id)

  const addDoc = (name: string, description: string, updated = now) => {
    const d = add(name, null, { mime: 'application/vnd.google-apps.document', description, updated })
    docs.set(d.id, { images: [{ w: 468, h: 234, alt: 'four-steps' }, { w: 200, h: 100, alt: '' }], paragraphs: 5 })
    return d
  }

  const ctx = createContext(g)
  runInContext(code, ctx)
  const call = (fn: string) => runInContext(`${fn}()`, ctx)
  const callWith = (fn: string, e: unknown) => { (ctx as Record<string, unknown>).__e = e; return runInContext(`${fn}(__e)`, ctx) }
  return { nodes, live, docs, props, log, cards, call, callWith, addDoc, watched, dispatches, posts, now, zones, folders: { freehand, proofs, study, sent, documents } }
}

test('a Doc tagged "freehand: proof" is sent once, and the tag says so', () => {
  const g = google()
  const doc = g.addDoc('freehand', 'my notes\nfreehand: proof')
  g.call('scanNow')

  const pdfs = g.live((x) => x.parent === g.folders.proofs.id)
  assert.deepEqual(pdfs.map((x) => x.name), [`freehand - proof 1.pdf`])
  const sentNames = g.live((x) => x.parent === g.folders.sent.id).map((x) => x.name).sort()
  assert.deepEqual(sentNames, [`freehand (proof 1, ${TODAY}).json`, `freehand (proof 1, ${TODAY}).md`])
  assert.equal(doc.description, `my notes\nfreehand: proof 1 sent ${TODAY}`)

  const record = JSON.parse(g.live((x) => x.name.endsWith('.json') && x.parent === g.folders.sent.id)[0].content)
  assert.equal(record.pages, 4)
  assert.equal(record.done_page, 4)
  assert.deepEqual(record.images, ['four-steps', null])
  assert.equal(record.source.revision, 'REV0123456789xyz')
  assert.equal(record.version, 'rev REV0123456')
  assert.equal(record.sha256, '00ffff')
  assert.equal(record.made_by, 'freehand-script')
  const snap = g.live((x) => x.name.endsWith('.md') && x.parent === g.folders.sent.id)[0].content
  assert.equal(snap, '# Title\n\n{{image:four-steps}}\n\nWords.\n')

  // the working copy was laid out for the e-ink device, then trashed
  const work = [...g.nodes.values()].find((x) => x.name.endsWith('(being made)'))!
  assert.ok(work.trashed)
  const laid = g.docs.get(work.id)!.laidOut!
  assert.equal(laid.pageWidth, 432)
  assert.equal(laid.marginRight, 100.8)
  assert.equal(laid.footer, `Google Doc: freehand · proof 1 · ${TODAY} · rev REV0123456`)
  assert.ok(laid.done)
  assert.deepEqual(g.docs.get(work.id)!.images.map((i) => [i.w, i.h]), [[295, 148], [200, 100]])
  assert.deepEqual(laid.lineSpacing, [1.5, 1.5, 1.5, 1.5, 1.5])

  // nothing left to do: a second scan sends nothing
  g.call('scanNow')
  assert.equal(g.live((x) => x.parent === g.folders.proofs.id).length, 1)
})

const laidOut = (g: ReturnType<typeof google>, name: string) => {
  const work = [...g.nodes.values()].filter((x) => x.name.startsWith(name) && x.name.endsWith('(being made)')).pop()!
  return g.docs.get(work.id)!.laidOut!
}
const settings = (g: ReturnType<typeof google>, more: Record<string, unknown>) => {
  const file = g.live((x) => x.name === 'settings.json')[0]
  file.content = JSON.stringify({ ...JSON.parse(file.content), ...more })
}

test("the page: the tag's words over the person's usual page, kept in the tag and the record", () => {
  const g = google()
  settings(g, { page: 'left', presets: { recipe: 'article huge' } })
  const doc = g.addDoc('soup', 'freehand: copy, page: recipe')
  doc.updated = g.now - 31 * 60 * 1000
  g.call('scanNow')
  const laid = laidOut(g, 'soup')
  assert.equal(Math.round(Number(laid.pageWidth)), 320, 'huge: the page is 6 in / 1.35')
  assert.equal(laid.marginLeft, laid.marginRight, 'an article has even margins, whichever hand')
  assert.equal(doc.description, `freehand: copy, page: recipe, updated ${TODAY}`)
  const record = JSON.parse(g.live((x) => x.name.endsWith('.json') && x.parent === g.folders.sent.id)[0].content)
  assert.equal(record.page, 'article huge left')

  const draft = g.addDoc('draft', 'freehand: proof, page: edit')
  g.call('scanNow')
  const edit = laidOut(g, 'draft')
  assert.deepEqual([edit.marginLeft, edit.marginRight], [100.8, 36], 'left-handed: the notes margin is on the left')
  assert.deepEqual(edit.lineSpacing, [2.5, 2.5, 2.5, 2.5, 2.5])
  assert.equal(draft.description, `freehand: proof 1 sent ${TODAY}, page: edit`)
})

test('the page: a proof with nowhere to write, or a word nobody knows, is an error in the tag', () => {
  const g = google()
  const a = g.addDoc('a', 'freehand: proof, page: article')
  const b = g.addDoc('b', 'freehand: proof, page: sudy')
  g.call('scanNow')
  assert.match(a.description, /^freehand: proof, page: article, error: a proof needs somewhere to write your edits/)
  assert.match(b.description, /^freehand: proof, page: sudy, error: page: no "sudy"/)
  assert.equal(g.live((x) => x.parent === g.folders.proofs.id).length, 0)
})

test('the page: a worksheet leaves room under each section, an empty one too, but not under a title', () => {
  const g = google()
  const doc = g.addDoc('agenda', 'freehand: copy, page: worksheet')
  // title, section, words, (blank), section, section (the one above is empty), subsection, words
  g.docs.get(doc.id)!.headings = ['TITLE', 'H1', 'NORMAL', '', 'H1', 'H1', 'H2', 'NORMAL']
  doc.updated = g.now - 31 * 60 * 1000
  g.call('scanNow')
  assert.deepEqual(laidOut(g, 'agenda').room, ['before 4: 126', 'before 5: 126', 'after 7: 126'])
})

test('the page: an agent asks for one, and a tag written for a copy never shapes a proof', () => {
  const g = google()
  const doc = g.addDoc('paper', 'freehand: copy, page: article')
  g.call('setup')
  const inbox = g.live((x) => x.folder && x.name === 'inbox')[0]
  const ask = (name: string, req: Record<string, unknown>) => g.nodes.set(name, { id: name, name: `${name}.json`, parent: inbox.id, folder: false, trashed: false,
    description: '', content: JSON.stringify({ op: 'send', docId: doc.id, ...req }), created: 0, updated: 0, mime: 'application/json' })
  ask('one', { mode: 'proof' })
  g.call('run')
  assert.equal(laidOut(g, 'paper').marginRight, 100.8, 'a proof on the usual page')
  assert.equal(doc.description, `freehand: proof 1 sent ${TODAY}`)
  ask('two', { mode: 'copy', page: 'reference' })
  g.call('run')
  assert.equal(Math.round(Number(laidOut(g, 'paper').pageWidth)), 497, 'small: the page is 6 in / 0.87')
  assert.equal(doc.description, `freehand: copy, page: reference, updated ${TODAY}`)
})

test('asking for another round sends proof 2 beside proof 1', () => {
  const g = google()
  const doc = g.addDoc('freehand', 'freehand: proof')
  g.call('scanNow')
  doc.description = 'freehand: proof'
  g.call('scanNow')
  assert.deepEqual(g.live((x) => x.parent === g.folders.proofs.id).map((x) => x.name),
    [`freehand - proof 1.pdf`, `freehand - proof 2.pdf`])
  assert.equal(doc.description, `freehand: proof 2 sent ${TODAY}`)
})

test('a copy waits until the Doc is quiet, then lands in its folder and is rewritten in place', () => {
  const now = Date.parse('2026-11-30T12:00:00Z')
  const g = google({ now })
  const doc = g.addDoc('reading', 'freehand: copy, folder: study/papers', now - 5 * 60 * 1000)
  g.call('scanNow')
  assert.equal(g.live((x) => x.name === 'reading.pdf').length, 0, 'edited 5 minutes ago: wait')

  doc.updated = now - 60 * 60 * 1000
  g.call('scanNow')
  const papers = g.live((x) => x.folder && x.name === 'papers')[0]
  assert.ok(papers, 'made study/papers')
  assert.deepEqual(g.live((x) => x.parent === papers.id).map((x) => x.name), ['reading.pdf'])
  assert.equal(doc.description, `freehand: copy, folder: study/papers, updated ${TODAY}`)
  assert.ok(g.live((x) => x.name === `reading (copy 1, ${TODAY}).json`).length)

  g.call('scanNow')
  assert.equal(g.live((x) => x.name.startsWith('reading (copy')).length, 2, 'unchanged since: not redone')

  doc.updated = now - 45 * 60 * 1000 + 1 // edited again (after the last copy), and quiet since
  g.props.set(`copy:${doc.id}`, String(now - 50 * 60 * 1000))
  g.call('scanNow')
  assert.ok(g.log.includes('update reading.pdf'), 'same file, new pages')
  assert.equal(g.live((x) => x.name === 'reading.pdf').length, 1)
  assert.ok(g.live((x) => x.name === `reading (copy 2, ${TODAY}).json`).length)
})

test('an agent asks through the inbox and gets an answer', () => {
  const g = google()
  const doc = g.addDoc('plan', '')
  g.call('setup') // makes the inbox
  const inbox = g.live((x) => x.folder && x.name === 'inbox')[0]
  g.nodes.set('req', { id: 'req', name: 'send-plan.json', parent: inbox.id, folder: false, trashed: false,
    description: '', content: JSON.stringify({ op: 'send', docId: doc.id, mode: 'proof' }), created: 0, updated: 0, mime: 'application/json' })
  g.call('run')
  const answer = JSON.parse(g.live((x) => x.name === 'send-plan.done.json')[0].content)
  assert.equal(answer.ok, true)
  assert.equal(answer.record.pdf, `plan - proof 1.pdf`)
  assert.ok(g.nodes.get('req')!.trashed)
  assert.equal(doc.description, `freehand: proof 1 sent ${TODAY}`)
})

test('a failure is written into the tag, and the Doc is skipped until the line is edited', () => {
  const g = google()
  const doc = g.addDoc('broken', 'freehand: proof')
  g.docs.delete(doc.id) // DocumentApp can't open it (as with a Doc that began as an import)
  g.call('scanNow')
  assert.match(doc.description, /^freehand: proof, error: /)
  const before = g.nodes.size
  g.call('scanNow')
  assert.equal(g.nodes.size, before, 'skipped while the error is there')
})

// ---------------------------------------------------------------------------------------------
// The watcher (the Supernote watcher, ported with its behaviour)

const runIn = (g: ReturnType<typeof google>, fn: string, e: unknown) => g.callWith(fn, e)
const ago = (now: number, minutes: number) => new Date(now - minutes * 60000).toISOString()
function watching(opts: { github?: number; lastSeen?: string | null } = {}) {
  const g = google({ github: opts.github })
  g.props.set('GITHUB_TOKEN', 'ghp_secret')
  g.props.set('GITHUB_REPO', 'me/memory')
  g.props.set('FOLDER_IDS', 'NOTEBOOKS, BOOKS')
  if (opts.lastSeen !== null) g.props.set('LAST_SEEN', opts.lastSeen ?? ago(g.now, 60))
  return g
}

test('watcher: nothing changed, nothing started', () => {
  const g = watching()
  g.call('run')
  assert.equal(g.dispatches.length, 0)
})

test('watcher: new pages, quiet for 3 minutes: the workflow starts once and LAST_SEEN moves on', () => {
  const g = watching()
  g.watched.push({ name: 'Ideas.note', parent: 'NOTEBOOKS', modifiedTime: ago(g.now, 10) },
    { name: 'Book.pdf.mark', parent: 'BOOKS', modifiedTime: ago(g.now, 5) })
  g.call('run')
  assert.deepEqual(g.dispatches, ['https://api.github.com/repos/me/memory/actions/workflows/supernote.yml/dispatches'])
  assert.equal(g.props.get('LAST_SEEN'), ago(g.now, 5))
  g.call('run')
  assert.equal(g.dispatches.length, 1, 'nothing new since')
})

test('watcher: a notebook that syncs late, older than one already read, still starts the workflow', () => {
  const g = watching()
  g.watched.push({ name: 'Later.note', parent: 'NOTEBOOKS', modifiedTime: ago(g.now, 5) })
  g.call('run')
  g.watched.push({ name: 'Earlier.note', parent: 'NOTEBOOKS', modifiedTime: ago(g.now, 30) })
  g.call('run')
  assert.equal(g.dispatches.length, 2)
  assert.equal(g.props.get('LAST_SEEN'), ago(g.now, 5), 'and LAST_SEEN does not move back')
  g.call('run')
  assert.equal(g.dispatches.length, 2, 'once')
})

test('watcher: a sync still uploading waits', () => {
  const g = watching()
  g.watched.push({ name: 'Ideas.note', parent: 'NOTEBOOKS', modifiedTime: ago(g.now, 1) })
  g.call('run')
  assert.equal(g.dispatches.length, 0)
  assert.ok(g.log.some((l) => /waiting for Drive to be quiet/.test(l)))
})

test('watcher: only notebooks and marks count; conflicts and excluded files never do', () => {
  const g = watching()
  g.watched.push({ name: 'book.pdf', parent: 'BOOKS', modifiedTime: ago(g.now, 10) },
    { name: 'Ideas_conflict_1.note', parent: 'NOTEBOOKS', modifiedTime: ago(g.now, 10) },
    { name: 'Private.note', parent: 'NOTEBOOKS', modifiedTime: ago(g.now, 10) })
  g.props.set('EXCLUDE', 'private.note')
  g.call('run')
  assert.equal(g.dispatches.length, 0)
})

test('watcher: if GitHub refuses, LAST_SEEN stays put so the next run retries, and sending still runs', () => {
  const g = watching({ github: 401 })
  const before = g.props.get('LAST_SEEN')
  g.watched.push({ name: 'Ideas.note', parent: 'NOTEBOOKS', modifiedTime: ago(g.now, 10) })
  const doc = g.addDoc('plan', 'freehand: proof')
  g.call('run')
  assert.equal(g.props.get('LAST_SEEN'), before)
  assert.ok(g.log.some((l) => /watcher: GitHub says the token is wrong/.test(l)))
  assert.equal(doc.description, `freehand: proof 1 sent ${TODAY}`)
})

test('watcher: a first run watches from now; without its settings it does nothing', () => {
  const g = watching({ lastSeen: null })
  g.watched.push({ name: 'Old.note', parent: 'NOTEBOOKS', modifiedTime: ago(g.now, 600) })
  g.call('run')
  assert.equal(g.dispatches.length, 0)
  assert.equal(g.props.get('LAST_SEEN'), new Date(g.now).toISOString())

  const bare = google()
  bare.call('run')
  assert.equal(bare.dispatches.length, 0)
  assert.equal(bare.props.get('LAST_SEEN'), undefined)
})

test('watcher: a missing setting or a 404 says exactly what to fix', () => {
  const g = watching()
  g.props.delete('GITHUB_REPO')
  assert.throws(() => g.call('dispatchNow'), /Set the script property GITHUB_REPO first/)
  g.props.set('GITHUB_REPO', 'https://github.com/me/memory')
  assert.throws(() => g.call('dispatchNow'), /GITHUB_REPO should be owner\/name/)
  const h = watching({ github: 404 })
  assert.throws(() => h.call('dispatchNow'), /can't find the workflow supernote.yml in me\/memory with this token/)
})

test('watcher: TARGET url POSTs what changed, with its token and headers, and never touches GitHub', () => {
  const g = watching()
  g.props.delete('GITHUB_TOKEN')
  g.props.delete('GITHUB_REPO')
  g.props.set('TARGET', 'url')
  g.props.set('WATCH_URL', 'https://hooks.example/read?key=abc')
  g.props.set('WATCH_TOKEN', 'tok')
  g.props.set('WATCH_HEADERS', '{"x-version": "1"}')
  g.watched.push({ name: 'Ideas.note', parent: 'NOTEBOOKS', modifiedTime: ago(g.now, 10) })
  g.call('run')
  assert.equal(g.dispatches.length, 0)
  assert.equal(g.posts.length, 1)
  assert.deepEqual(g.posts[0].body, { text: '1 file(s) changed on the e-ink device: Ideas.note', changed: ['Ideas.note'] })
  assert.deepEqual(g.posts[0].headers, { 'x-version': '1', Authorization: 'Bearer tok' })
  assert.equal(g.props.get('LAST_SEEN'), ago(g.now, 10))
})

test('watcher: a URL that refuses keeps LAST_SEEN, so the next run retries', () => {
  const g = watching({ github: 500 })
  g.props.set('TARGET', 'url')
  g.props.set('WATCH_URL', 'https://hooks.example/read')
  const before = g.props.get('LAST_SEEN')
  g.watched.push({ name: 'Ideas.note', parent: 'NOTEBOOKS', modifiedTime: ago(g.now, 10) })
  g.call('run')
  assert.equal(g.props.get('LAST_SEEN'), before)
  assert.ok(g.log.some((l) => /WATCH_URL answered 500/.test(l)))
})

test('watcher: while the computer\'s watcher is fresh it does the work; once stale, the script takes over', () => {
  const g = watching()
  g.call('setup') // makes the inbox
  const inbox = g.live((x) => x.folder && x.name === 'inbox')[0]
  const alive = { id: 'alive', name: 'freehand-watcher.json', parent: inbox.id, folder: false, trashed: false, description: '',
    content: JSON.stringify({ at: ago(g.now, 3) }), created: 0, updated: 0, mime: 'application/json' }
  g.nodes.set('alive', alive)
  g.watched.push({ name: 'Ideas.note', parent: 'NOTEBOOKS', modifiedTime: ago(g.now, 10) })
  g.call('run')
  assert.equal(g.dispatches.length, 0, 'left to the computer')
  assert.equal(g.props.get('LAST_SEEN'), ago(g.now, 10), 'and not replayed later')
  assert.ok(g.log.some((l) => /left to the watcher on your computer/.test(l)))

  alive.content = JSON.stringify({ at: ago(g.now, 30) })
  g.watched.push({ name: 'Book.pdf.mark', parent: 'BOOKS', modifiedTime: ago(g.now, 5) })
  g.call('run')
  assert.equal(g.dispatches.length, 1, 'stale: the script starts the reading itself')
})

// ---------------------------------------------------------------------------------------------
// The panel in a Doc, and clearing proofs

test('panel: "Send as a proof" queues a request, and the next run sends it', () => {
  const g = google()
  const doc = g.addDoc('plan', '')
  g.call('setup')
  const res = runIn(g, 'sendFromPanel', { commonEventObject: { parameters: { docId: doc.id, mode: 'proof' }, formInputs: {} }, docs: { id: doc.id } })
  assert.ok(res, 'returns an action response')
  const req = g.live((x) => x.name.startsWith(`panel-${doc.id}-`))
  assert.equal(req.length, 1)
  assert.deepEqual(JSON.parse(req[0].content), { op: 'send', docId: doc.id, mode: 'proof' })
  g.call('run')
  assert.deepEqual(g.live((x) => x.parent === g.folders.proofs.id).map((x) => x.name), [`plan - proof 1.pdf`])
  assert.equal(doc.description, `freehand: proof 1 sent ${TODAY}`)
})

test('panel: a reading copy remembers its folder in the tag and lands there', () => {
  const g = google()
  const doc = g.addDoc('reading', 'my notes')
  g.call('setup')
  runIn(g, 'sendFromPanel', { commonEventObject: { parameters: { docId: doc.id, mode: 'copy' }, formInputs: { folder: { '': { stringInputs: { value: ['study/papers'] } } } } }, docs: { id: doc.id } })
  assert.equal(doc.description, 'my notes\nfreehand: copy, folder: study/papers')
  g.call('run')
  const papers = g.live((x) => x.folder && x.name === 'papers')[0]
  assert.deepEqual(g.live((x) => x.parent === papers.id).map((x) => x.name), ['reading.pdf'])
  assert.equal(doc.description, `my notes\nfreehand: copy, folder: study/papers, updated ${TODAY}`)
})

test('panel: the page picked goes into the request, and into a copy\'s tag', () => {
  const g = google()
  const doc = g.addDoc('reading', '')
  g.call('setup')
  const pick = (mode: string, page: string) => runIn(g, 'sendFromPanel', { commonEventObject: { parameters: { docId: doc.id, mode }, formInputs: { [`${mode}Page`]: { '': { stringInputs: { value: [page] } } } } }, docs: { id: doc.id } })
  pick('copy', 'article')
  assert.equal(doc.description, 'freehand: copy, page: article')
  assert.equal(JSON.parse(g.live((x) => x.name.startsWith(`panel-${doc.id}-`))[0].content).page, 'article')
  pick('proof', '')
  assert.equal(JSON.parse(g.live((x) => x.name.startsWith(`panel-${doc.id}-`)).pop()!.content).page, undefined, 'the usual page: nothing to say')
})

test('panel: the page picker offers the usual page, then every preset the mode can use, their own too', () => {
  const g = google()
  settings(g, { page: 'left', presets: { recipe: 'article huge' } })
  const doc = g.addDoc('reading', 'freehand: copy, page: article open')
  runIn(g, 'onDocsHomepage', { docs: { id: doc.id } })
  const items = g.cards.filter((b) => b.startsWith('addItem(') && /page|: |open/i.test(b))
  const proof = items.slice(0, items.findIndex((b, i) => i > 0 && b.startsWith('addItem(Your usual page')))
  assert.deepEqual(proof, ['addItem(Your usual page (study left),,)', 'addItem(study: a wide margin for notes,study,)', 'addItem(edit: a margin and double spacing,edit,)', 'addItem(worksheet: room under each section,worksheet,)'])
  assert.ok(items.includes('addItem(recipe: article huge,recipe,)'))
  assert.equal(items.at(-1), 'addItem(article open,article open,)', 'what the tag already says stays pickable')
})

test('panel: the card shows the tag and asks to read a Doc it may not see yet', () => {
  const g = google()
  const doc = g.addDoc('plan', 'freehand: proof 2 sent 2026-11-29')
  const card = runIn(g, 'onDocsHomepage', { commonEventObject: { parameters: {} }, docs: { id: doc.id } }) as { kind: string }
  assert.equal(card.kind, 'newCardBuilder')
  const ask = runIn(g, 'onDocsHomepage', { commonEventObject: { parameters: {} }, docs: { addonHasFileScopePermission: false } }) as { built: string[] }
  assert.ok(ask.built.some((b) => b.startsWith('addSection')))
})

test('clear: trashes proofs in the proofs folder, and nothing else', () => {
  const g = google()
  g.call('setup')
  const inbox = g.live((x) => x.folder && x.name === 'inbox')[0]
  const pdf = [...g.nodes.values()].find((x) => x.id === g.folders.proofs.id)!
  g.nodes.set('p1', { id: 'p1', name: 'old (proof 1, 2026-11-29).pdf', parent: pdf.id, folder: false, trashed: false, description: '', content: '', created: 0, updated: 0, mime: 'application/pdf' })
  g.nodes.set('elsewhere', { id: 'elsewhere', name: 'keep.pdf', parent: g.folders.study.id, folder: false, trashed: false, description: '', content: '', created: 0, updated: 0, mime: 'application/pdf' })
  g.nodes.set('req2', { id: 'req2', name: 'clear.json', parent: inbox.id, folder: false, trashed: false, description: '',
    content: JSON.stringify({ op: 'clear', fileIds: ['p1', 'elsewhere'] }), created: 0, updated: 0, mime: 'application/json' })
  g.call('run')
  assert.ok(g.nodes.get('p1')!.trashed)
  assert.ok(!g.nodes.get('elsewhere')!.trashed)
  const answer = JSON.parse(g.live((x) => x.name === 'clear.done.json')[0].content)
  assert.deepEqual(answer.cleared, ['old (proof 1, 2026-11-29).pdf'])
  assert.equal(answer.refused.length, 1)
})

// Paper from git: the "Send to paper" workflow leaves PDFs as artifacts; the script places them.
const entry = (file: string, mode: 'copy' | 'proof', folderId: string, under: string[], name: string) =>
  ({ file, source: `docs/${file}.md`, mode, path: `Supernote/Document/${under.join('/')}/${name}`, folder: { path: 'Supernote/Document', id: folderId }, under, name, commit: 'abc1234' })
const batchOf = (artifact: string, entries: ReturnType<typeof entry>[], pdfs: Record<string, string>) =>
  ({ 'paper-batch.json': JSON.stringify({ paper: 1, artifact, commit: 'abc1234', created: '2026-12-01T20:00:00Z', entries }), ...pdfs })

test('paper: artifacts are placed oldest first, copies in place, proofs as new files, then deleted', () => {
  const artifacts: FakeArtifact[] = []
  const g = google({ artifacts })
  g.props.set('GITHUB_TOKEN', 't'); g.props.set('GITHUB_REPO', 'me/notes')
  const docs = g.folders.documents.id
  // a copy was placed last week, and the person has marked it
  const dives = g.live((x) => x.id === g.folders.study.id)[0]
  const divesFolder = { id: 'dives', name: 'reading', parent: dives.id, folder: true, trashed: false, description: '', content: '', created: 0, updated: 0, mime: '' }
  g.nodes.set('dives', divesFolder)
  g.nodes.set('old45', { id: 'old45', name: '07 Reading.pdf', parent: 'dives', folder: false, trashed: false, description: '', content: '%PDF v1', created: 0, updated: 0, mime: 'application/pdf' })
  g.nodes.set('mark45', { id: 'mark45', name: '07 Reading.pdf.mark', parent: 'dives', folder: false, trashed: false, description: '', content: 'ink', created: 0, updated: 0, mime: '' })

  // the record of that earlier send names the file it placed
  g.nodes.set('rec45', { id: 'rec45', name: '07 Reading (copy 1, 2026-11-20).json', parent: g.folders.sent.id, folder: false, trashed: false, description: '', content: JSON.stringify({ pdf_id: 'old45' }), created: 0, updated: 0, mime: 'application/json' })
  const reading = { ...entry('001.pdf', 'copy', 'dives', [], '07 Reading.pdf'), record_name: '07 Reading (copy 2, 2026-12-01)' }

  artifacts.push(
    { id: 2, name: 'paper-bbbbbbb-1', created_at: '2026-12-01T21:00:00Z', files: batchOf('paper-bbbbbbb-1', [reading], { '001.pdf': '%PDF v3' }) },
    { id: 1, name: 'paper-aaaaaaa-1', created_at: '2026-12-01T20:00:00Z', files: batchOf('paper-aaaaaaa-1', [
      reading,
      entry('002.pdf', 'copy', docs, ['courses', 'New Course'], '01 Intro.pdf'),
      entry('003.pdf', 'proof', g.folders.proofs.id, [], 'piece (proof 2026-12-01).pdf'),
    ], { '001.pdf': '%PDF v2', '002.pdf': '%PDF intro', '003.pdf': '%PDF proof' }) },
    { id: 3, name: 'something-else', created_at: '2026-12-01T19:00:00Z', files: {} },
    // Another workflow's artifact that only starts like ours: left alone, and it holds nothing up.
    { id: 4, name: 'paper-bench-manifest', created_at: '2026-12-01T18:00:00Z', files: { 'manifest.json': '{}' } },
  )
  g.call('run')

  assert.equal(g.nodes.get('old45')!.content, '%PDF v3', 'same file, newest pages last')
  assert.deepEqual(g.log.filter((l) => l.startsWith('update')), ['update 07 Reading.pdf', 'update 07 Reading.pdf'])
  assert.equal(g.live((x) => x.name === '07 Reading.pdf.mark' && x.id !== 'mark45').length, 2, 'the marked copy kept before each rewrite')
  assert.ok(g.live((x) => x.folder && x.name === 'kept').length)
  const course = g.live((x) => x.folder && x.name === 'New Course')[0]
  assert.equal(g.nodes.get(course.parent!)!.name, 'courses')
  assert.equal(g.live((x) => x.parent === course.id)[0].content, '%PDF intro')
  assert.deepEqual(g.live((x) => x.parent === g.folders.proofs.id).map((x) => x.name), ['piece (proof 2026-12-01).pdf'])
  assert.deepEqual(artifacts.map((a) => [a.name, !!a.deleted]), [['paper-bbbbbbb-1', true], ['paper-aaaaaaa-1', true], ['something-else', false], ['paper-bench-manifest', false]])
  const rec = JSON.parse(g.live((x) => x.name === `notes paper-aaaaaaa-1 (placed ${TODAY}).json`)[0].content)
  assert.deepEqual(rec.entries.map((r: { mode: string; created?: boolean }) => [r.mode, !!r.created]), [['copy', false], ['copy', true], ['proof', true]])
  assert.equal(g.props.get('PAPER_1'), undefined, 'progress cleared once deleted')
})

test("paper: an artifact from a fork's pull request is never placed or deleted, whatever its name", () => {
  const artifacts: FakeArtifact[] = []
  const g = google({ artifacts })
  g.props.set('GITHUB_TOKEN', 't'); g.props.set('GITHUB_REPO', 'me/notes')
  const proofs = g.folders.proofs.id
  const one = (id: number, name: string, pdf: string, more: Partial<FakeArtifact> = {}): FakeArtifact =>
    ({ id, name, created_at: `2026-12-01T2${id}:00:00Z`, files: batchOf(name, [entry('001.pdf', 'proof', proofs, [], `${pdf}.pdf`)], { '001.pdf': '%PDF' }), ...more })
  artifacts.push(
    one(1, 'paper-aaaaaaa-1', 'from a fork', { fork: true }), // the oldest, and it holds nothing up
    one(2, 'paper-bbbbbbb-1', 'no run named', { noRun: true }),
    one(3, 'paper-ccccccc-1', 'our own'),
  )
  g.call('run')
  g.call('run')

  assert.deepEqual(g.live((x) => x.parent === proofs).map((x) => x.name), ['our own.pdf'])
  assert.deepEqual(artifacts.map((a) => [a.name, !!a.deleted]), [['paper-aaaaaaa-1', false], ['paper-bbbbbbb-1', false], ['paper-ccccccc-1', true]])
  assert.equal(g.live((x) => x.name.includes('paper-aaaaaaa-1') || x.name.includes('paper-bbbbbbb-1')).length, 0, 'no record of either')
})

test('paper: if GitHub will not delete, the PDFs stay placed and the next run does not place them twice', () => {
  const artifacts: FakeArtifact[] = [{ id: 7, name: 'paper-ccccccc-1', created_at: '2026-12-01T20:00:00Z',
    files: batchOf('paper-ccccccc-1', [entry('001.pdf', 'proof', 'PROOFS', [], 'p (proof 2026-12-01).pdf')], { '001.pdf': '%PDF' }) }]
  const g = google({ artifacts, deleteCode: 403 })
  g.props.set('GITHUB_TOKEN', 't'); g.props.set('GITHUB_REPO', 'me/notes')
  artifacts[0].files = batchOf('paper-ccccccc-1', [entry('001.pdf', 'proof', g.folders.proofs.id, [], 'p (proof 2026-12-01).pdf')], { '001.pdf': '%PDF' })
  g.call('run')
  assert.ok(g.log.some((l) => /would not delete it \(403\): the token needs Actions read and write/.test(l)))
  g.call('run')
  assert.equal(g.live((x) => x.parent === g.folders.proofs.id).length, 1, 'one proof, not two')
})

test('paper: a proof deleted on Drive is sent again, not taken for "already there"', () => {
  const artifacts: FakeArtifact[] = []
  const g = google({ artifacts })
  g.props.set('GITHUB_TOKEN', 't'); g.props.set('GITHUB_REPO', 'me/notes')
  const proof = (id: number, name: string) => ({ id, name, created_at: '2026-12-01T20:00:00Z',
    files: batchOf(name, [entry('001.pdf', 'proof', g.folders.proofs.id, [], 'p (proof 2026-12-01).pdf')], { '001.pdf': `%PDF ${id}` }) })
  artifacts.push(proof(8, 'paper-ddddddd-1'))
  g.call('run')
  const first = g.live((x) => x.parent === g.folders.proofs.id)[0]
  first.trashed = true
  artifacts.push(proof(9, 'paper-eeeeeee-1'))
  g.call('run')
  const placed = g.live((x) => x.parent === g.folders.proofs.id)
  assert.equal(placed.length, 1)
  assert.notEqual(placed[0].id, first.id, 'a new file, not the one in the trash')
})

test('paper: without the GitHub settings nothing is fetched, and a bad path is refused', () => {
  const g = google({ artifacts: [] })
  g.call('run') // no token: no fetch (the fake would assert on a missing Authorization header)
  g.props.set('GITHUB_TOKEN', 't'); g.props.set('GITHUB_REPO', 'me/notes')
  const artifacts: FakeArtifact[] = [{ id: 9, name: 'paper-ddddddd-1', created_at: '2026-12-01T20:00:00Z',
    files: batchOf('paper-ddddddd-1', [entry('001.pdf', 'copy', g.folders.documents.id, ['..'], 'x.pdf')], { '001.pdf': '%PDF' }) }]
  const g2 = google({ artifacts })
  g2.props.set('GITHUB_TOKEN', 't'); g2.props.set('GITHUB_REPO', 'me/notes')
  g2.call('run')
  assert.ok(g2.log.some((l) => /paper: not a folder path/.test(l)))
  assert.equal(artifacts[0].deleted, undefined, 'left for a person to look at')
})

test('paper: a batch with no Drive IDs goes to the settings folders, and each record and snapshot is filed', () => {
  const artifacts: FakeArtifact[] = []
  const g = google({ artifacts })
  g.props.set('GITHUB_TOKEN', 't'); g.props.set('GITHUB_REPO', 'me/notes')
  const sent = (file: string, record_name: string) => ({ record: file.replace('.pdf', '.json'), snapshot: file.replace('.pdf', '.md'), record_name })
  const entries = [
    { ...entry('001.pdf', 'copy', '', [], 'Reading.pdf'), folder: { path: 'copies', id: '', setting: 'copies' }, ...sent('001.pdf', 'Reading (copy 1, 2026-12-03)') },
    { ...entry('002.pdf', 'copy', '', ['papers'], 'Paper.pdf'), folder: { path: 'Supernote/Document', id: '', setting: 'documents' }, ...sent('002.pdf', 'Paper (copy 1, 2026-12-03)') },
    { ...entry('003.pdf', 'proof', '', [], 'notes plan - proof 1.pdf'), folder: { path: 'proofs', id: '', setting: 'proofs' }, ...sent('003.pdf', 'notes plan (proof 1, 2026-12-03)') },
  ]
  const files: Record<string, string> = { 'paper-batch.json': JSON.stringify({ paper: 1, artifact: 'paper-eeeeeee-2-1', commit: 'abc1234', created: '2026-12-03T20:00:00Z', entries }) }
  for (const n of ['001', '002', '003']) Object.assign(files, { [`${n}.pdf`]: `%PDF ${n}`, [`${n}.json`]: JSON.stringify({ freehand: 1, name: n }), [`${n}.md`]: `words ${n}\n` })
  artifacts.push({ id: 11, name: 'paper-eeeeeee-2-1', created_at: '2026-12-03T20:00:00Z', files })
  g.call('run')

  assert.deepEqual(g.live((x) => x.parent === g.folders.study.id && !x.folder).map((x) => x.name), ['Reading.pdf'])
  const papers = g.live((x) => x.folder && x.name === 'papers')[0]
  assert.equal(papers.parent, g.folders.documents.id)
  assert.deepEqual(g.live((x) => x.parent === g.folders.proofs.id).map((x) => x.name), ['notes plan - proof 1.pdf'])
  const proofPdf = g.live((x) => x.parent === g.folders.proofs.id)[0]
  const rec = JSON.parse(g.live((x) => x.parent === g.folders.sent.id && x.name === 'notes plan (proof 1, 2026-12-03).json')[0].content)
  assert.equal(rec.pdf_id, proofPdf.id, 'the record knows which Drive file it describes')
  assert.equal(g.live((x) => x.parent === g.folders.sent.id && x.name === 'notes plan (proof 1, 2026-12-03).md')[0].content, 'words 003\n')
  assert.ok(artifacts[0].deleted)
})

test('paper: the same words sent again leave the copy and its marks alone, and make no second proof', () => {
  const artifacts: FakeArtifact[] = []
  const g = google({ artifacts })
  g.props.set('GITHUB_TOKEN', 't'); g.props.set('GITHUB_REPO', 'me/notes')
  // One push: a copy and a proof, each with the fingerprint of its words. `day` and `round` are what a
  // sender that lost its note of the last send would write: a new date and the next round.
  const push = (id: number, day: string, round: number, copyPrint: string, pdf: string): FakeArtifact => {
    const entries = [
      { ...entry('001.pdf', 'copy', '', [], "Sav's Reading.pdf"), folder: { path: 'copies', id: '', setting: 'copies' },
        record: '001.json', snapshot: '001.md', record_name: `Sav's Reading (copy ${round}, ${day})`, fingerprint: copyPrint },
      { ...entry('002.pdf', 'proof', '', [], `notes plan - proof ${round}.pdf`), folder: { path: 'proofs', id: '', setting: 'proofs' },
        record: '002.json', snapshot: '002.md', record_name: `notes plan (proof ${round}, ${day})`, fingerprint: 'plan-words' },
    ]
    const name = `paper-${String(id).repeat(7)}-1`
    const files: Record<string, string> = { 'paper-batch.json': JSON.stringify({ paper: 1, artifact: name, commit: 'abc1234', created: `${day}T20:00:00Z`, entries }) }
    for (const n of ['001', '002']) Object.assign(files, { [`${n}.pdf`]: `%PDF ${pdf} ${n}`, [`${n}.json`]: JSON.stringify({ freehand: 1 }), [`${n}.md`]: `words ${n}\n` })
    return { id, name, created_at: `${day}T20:00:00Z`, files }
  }
  const copies = () => g.live((x) => x.parent === g.folders.study.id && !x.folder)
  const proofs = () => g.live((x) => x.parent === g.folders.proofs.id).map((x) => x.name)
  // What was sent, by title: the sent folder also holds one note per batch placed ("... (placed <day>).json").
  const records = () => g.live((x) => x.parent === g.folders.sent.id && x.name.endsWith('.json') && !x.name.includes('(placed ')).map((x) => x.name).sort()

  artifacts.push(push(1, '2026-12-03', 1, 'reading-words', 'first'))
  g.call('run')
  assert.deepEqual(records(), ['Sav\'s Reading (copy 1, 2026-12-03).json', 'notes plan (proof 1, 2026-12-03).json'])
  const record = JSON.parse(g.live((x) => x.name === 'Sav\'s Reading (copy 1, 2026-12-03).json')[0].content)
  assert.equal(record.fingerprint, 'reading-words', 'each record is filed with its fingerprint')
  // The person marks the copy on the device.
  g.nodes.set('ink', { id: 'ink', name: "Sav's Reading.pdf.mark", parent: g.folders.study.id, folder: false, trashed: false, description: '', content: 'ink', created: 0, updated: 0, mime: '' })

  // The same words again, rendered afresh (new bytes), as round 2 on another day.
  artifacts.push(push(2, '2026-12-04', 2, 'reading-words', 'second'))
  g.call('run')
  assert.equal(copies().find((x) => x.name === "Sav's Reading.pdf")!.content, '%PDF first 001', 'the copy on the device is not rewritten')
  assert.deepEqual(g.log.filter((l) => l.startsWith('update')), [])
  assert.equal(g.live((x) => x.folder && x.name === 'kept').length, 0, 'so no marked copy had to be kept')
  assert.deepEqual(proofs(), ['notes plan - proof 1.pdf'], 'no second proof of the same words')
  assert.deepEqual(records(), ['Sav\'s Reading (copy 1, 2026-12-03).json', 'notes plan (proof 1, 2026-12-03).json'], 'and nothing new is filed')
  assert.ok(artifacts[1].deleted, 'the batch is done with all the same')

  // New words in the copy: it is rewritten, and the marked one is kept first.
  artifacts.push(push(3, '2026-12-05', 2, 'new-words', 'third'))
  g.call('run')
  assert.equal(copies().find((x) => x.name === "Sav's Reading.pdf")!.content, '%PDF third 001')
  assert.equal(g.live((x) => x.folder && x.name === 'kept').length, 1)
  assert.deepEqual(proofs(), ['notes plan - proof 1.pdf'])
  assert.deepEqual(records(), ['Sav\'s Reading (copy 1, 2026-12-03).json', 'Sav\'s Reading (copy 2, 2026-12-05).json', 'notes plan (proof 1, 2026-12-03).json'])
})

test("paper: a PDF in the folder that Freehand didn't place is never replaced", () => {
  const artifacts: FakeArtifact[] = []
  const g = google({ artifacts })
  g.props.set('GITHUB_TOKEN', 't'); g.props.set('GITHUB_REPO', 'me/notes')
  const study = g.folders.study.id
  g.nodes.set('theirs', { id: 'theirs', name: 'Reading.pdf', parent: study, folder: false, trashed: false, description: '', content: '%PDF theirs', created: 0, updated: 0, mime: 'application/pdf' })
  const e = { ...entry('001.pdf', 'copy', study, [], 'Reading.pdf'), record_name: 'Reading (copy 1, 2026-12-01)' }
  artifacts.push({ id: 1, name: 'paper-aaaaaaa-1', created_at: '2026-12-01T20:00:00Z', files: batchOf('paper-aaaaaaa-1', [e], { '001.pdf': '%PDF ours' }) })
  g.call('run')
  assert.equal(g.nodes.get('theirs')!.content, '%PDF theirs', 'their file is untouched')
  assert.deepEqual(g.log.filter((l) => l.startsWith('update')), [])
  assert.deepEqual(g.live((x) => x.parent === study && !x.folder).map((x) => [x.name, x.content]).sort(), [['Reading (2).pdf', '%PDF ours'], ['Reading.pdf', '%PDF theirs']])
})

test('paper: every repo in repos.json, each with its owner\'s token; one failing never holds back the rest', () => {
  const pdf = (artifact: string, repo: string, id: number): FakeArtifact => ({ id, repo, name: artifact, created_at: '2026-12-03T20:00:00Z',
    files: { 'paper-batch.json': JSON.stringify({ paper: 1, artifact, commit: 'abc1234', created: 'x', entries: [
      { ...entry('001.pdf', 'proof', '', [], `${artifact} - proof 1.pdf`), folder: { path: 'proofs', id: '', setting: 'proofs' } }] }), '001.pdf': '%PDF' } })
  const auth: string[] = []
  const artifacts = [pdf('paper-aaaaaaa-1', 'org/notes', 1), pdf('paper-bbbbbbb-1', 'other/site', 2), pdf('paper-ccccccc-1', 'org/broken', 3)]
  const g = google({ artifacts, auth, denied: ['org/broken'] })
  g.nodes.set('repos', { id: 'repos', name: 'repos.json', parent: g.folders.freehand.id, folder: false, trashed: false, description: '',
    content: JSON.stringify({ repos: ['org/broken', 'org/notes', 'other/site', 'not a repo'] }), created: 0, updated: 0, mime: 'application/json' })
  g.props.set('GITHUB_TOKEN', 'org-token'); g.props.set('GITHUB_TOKEN_OTHER', 'other-token')
  g.call('run')
  assert.deepEqual(g.live((x) => x.parent === g.folders.proofs.id).map((x) => x.name).sort(), ['paper-aaaaaaa-1 - proof 1.pdf', 'paper-bbbbbbb-1 - proof 1.pdf'])
  assert.ok(auth.includes('other/site Bearer other-token') && auth.includes('org/notes Bearer org-token'), 'each owner\'s own token')
  assert.ok(g.log.some((l) => /paper: listing artifacts: GitHub says 403 .*\(org\/broken\)/.test(l)))
  assert.deepEqual(artifacts.map((a) => !!a.deleted), [true, true, false])
})

test('paper: the inbox answers which repos are reachable, never with a token', () => {
  const g = google({ artifacts: [], denied: ['org/broken'] })
  g.props.set('GITHUB_REPOS', 'org/notes, org/broken, solo/x'); g.props.set('GITHUB_TOKEN_ORG', 'secret-org')
  g.call('setup')
  const inbox = g.live((x) => x.folder && x.name === 'inbox')[0]
  g.nodes.set('q', { id: 'q', name: 'paper.json', parent: inbox.id, folder: false, trashed: false, description: '', content: '{"op": "paper"}', created: 0, updated: 0, mime: 'application/json' })
  g.call('run')
  const answer = g.live((x) => x.name === 'paper.done.json')[0].content
  assert.doesNotMatch(answer, /secret/)
  assert.deepEqual(JSON.parse(answer).repos.map((r: { repo: string; ok: boolean; error?: string }) => [r.repo, r.ok, r.error?.slice(0, 22) ?? '']), [
    ['org/notes', true, ''], ['org/broken', false, 'listing artifacts: Git'], ['solo/x', false, 'no token for solo: set'],
  ])
})

test('dates are in the person\'s time zone from settings.json, else the script\'s own', () => {
  const g = google()
  g.addDoc('plan', 'freehand: proof')
  g.call('scanNow')
  assert.ok(g.zones.length && g.zones.every((z) => z === 'America/Los_Angeles'), 'no timeZone in settings: the script\'s')
  const h = google()
  const settings = h.live((x) => x.name === 'settings.json')[0]
  settings.content = JSON.stringify({ ...JSON.parse(settings.content), timeZone: 'Europe/Paris' })
  h.addDoc('plan', 'freehand: proof')
  h.call('scanNow')
  assert.ok(h.zones.length && h.zones.every((z) => z === 'Europe/Paris'))
})
