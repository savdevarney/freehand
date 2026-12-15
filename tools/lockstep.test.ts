/**
 * Skills, docs and commands stay in step. A skill is the recipe an agent follows and a guide is the
 * same recipe for a person; both may only name commands and options the `freehand` command has.
 * The README and the other pages in the repo are held to the same, and to the files, docs pages
 * and npm scripts they point at.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { COMMANDS } from '../cli/freehand.ts'
import { SKILLS } from '../cli/skill-list.ts'
import { calls, codeIn, commandsIn, headerNotes, skills } from '../docs-site/scripts/reference.ts'

const ROOT = join(import.meta.dirname, '..')
const DOCS = join(ROOT, 'docs-site/src/content/docs')
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8')
const mdIn = (dir: string): string[] => readdirSync(join(ROOT, dir)).filter((f) => /\.mdx?$/.test(f)).map((f) => join(dir, f))

const SKILL_FILES = Object.values(SKILLS).map((dir) => `skills/${dir}/SKILL.md`)
/** What a person learns from: the tutorials and the guides. */
const TAUGHT = [...mdIn('docs-site/src/content/docs/tutorials'), ...mdIn('docs-site/src/content/docs/how-to'), ...mdIn('docs-site/src/content/docs/devices/supernote'), ...mdIn('docs-site/src/content/docs/devices/remarkable')]
/** Everything hand-written that names commands. The generated reference is made from the code. */
const WRITTEN = [...SKILL_FILES, 'skills/apply/marks.md', ...TAUGHT, ...mdIn('docs-site/src/content/docs/explanation'), 'docs-site/src/content/docs/index.mdx',
  'docs-site/src/content/docs/reference/paper-yml.md', 'docs-site/src/content/docs/reference/settings-json.md', 'README.md']

test('every skill has its folder, and every skill folder is a skill', () => {
  for (const [name, dir] of Object.entries(SKILLS)) {
    assert.ok(existsSync(join(ROOT, 'skills', dir, 'SKILL.md')), name)
    assert.match(read(`skills/${dir}/SKILL.md`), new RegExp(`^---\\nname: ${name}\\n`), `${dir}/SKILL.md is named ${name}`)
  }
  const folders = readdirSync(join(ROOT, 'skills'), { withFileTypes: true }).filter((e) => e.isDirectory() && existsSync(join(ROOT, 'skills', e.name, 'SKILL.md'))).map((e) => e.name)
  assert.deepEqual(folders.sort(), Object.values(SKILLS).sort())
})

test('skills and docs only name commands that exist', () => {
  for (const file of WRITTEN) {
    for (const { command } of calls(read(file))) assert.ok(command in COMMANDS, `${file} says \`freehand ${command}\`, which isn't a command`)
  }
})

test('skills and docs only use options a command\'s own notes list', () => {
  const notes = Object.fromEntries(Object.entries(COMMANDS).map(([name, c]) => [name, headerNotes(read(c.script))]))
  for (const file of WRITTEN) {
    for (const { command, rest } of calls(read(file))) {
      if (!(command in COMMANDS)) continue
      for (const [flag] of rest.matchAll(/(?<![\w-])--[a-z][a-z-]*/g)) {
        if (flag === '--help') continue // every command takes it (src/command.ts)
        assert.ok(notes[command].includes(flag), `${file} uses \`freehand ${command} ${flag}\`, which ${COMMANDS[command].script}'s notes don't list`)
      }
    }
  }
})

test('a skill runs the freehand command, never a script by its path', () => {
  for (const file of [...SKILL_FILES, 'skills/apply/marks.md']) {
    const paths = codeIn(read(file)).flatMap((code) => code.match(/\bnode (?:skills|src)\/[\w./-]+\.ts/g) ?? [])
    assert.deepEqual(paths, [], `${file} runs a script by path: it only works in a clone. Use the freehand command.`)
  }
})

test('every command is taught in a tutorial or a guide, and used by a skill', () => {
  const taught = new Set(TAUGHT.flatMap((f) => commandsIn(read(f)).map((c) => c.split(' ')[0])))
  const used = new Set(skills().flatMap((s) => s.commands.map((c) => c.split(' ')[0])))
  for (const name of Object.keys(COMMANDS)) {
    assert.ok(taught.has(name), `no tutorial or guide shows \`freehand ${name}\``)
    assert.ok(used.has(name), `no skill uses \`freehand ${name}\``)
  }
})

test('every skill is named in a guide a person would read', () => {
  const guides = [...TAUGHT.map(read), read('docs-site/src/content/docs/reference/skills.md')].join('\n')
  for (const name of Object.keys(SKILLS)) assert.ok(guides.includes(name), name)
  assert.ok(existsSync(join(DOCS, 'reference/skills.md')))
})

// The seams and the loop's rules are written in three places: the docs' explanation, the repo's
// extending guide, and the freehand-adapt skill an agent follows to change a fork. They say the same.
const SEAMS_PAGE = 'docs-site/src/content/docs/explanation/the-six-seams.md'
const KEEPERS = [SEAMS_PAGE, 'docs/extending.md', 'skills/adapt/SKILL.md']

/** The rules under a "what every piece keeps" heading: each bullet's bold opening, without its last full stop. */
function rulesIn(markdown: string): string[] {
  const section = /^## (?:What every piece keeps|\d+\. Keep the contract)\n([\s\S]*?)(?=^## )/m.exec(markdown)?.[1] ?? ''
  return [...section.matchAll(/^- \*\*(.+?)\*\*/gm)].map((m) => m[1].replace(/[.:]$/, ''))
}

test('the six seams have the same names wherever they are listed', () => {
  // The page has two tables by seam (what plugs in, and where each shows up): both list the same six.
  const listed = [...read(SEAMS_PAGE).matchAll(/^\| \*\*(A [\w ]+)\*\* \|/gm)].map((m) => m[1])
  const seams = [...new Set(listed)]
  assert.equal(seams.length, 6, `the seams page lists six seams, found: ${seams.join(', ')}`)
  assert.equal(listed.length, 12, 'each seam is in both of the page\'s tables')
  const extending = read('docs/extending.md'), adapt = read('skills/adapt/SKILL.md')
  for (const seam of seams) {
    assert.match(extending, new RegExp(`^## ${seam}\\b`, 'm'), `docs/extending.md has no section for "${seam}"`)
    assert.ok(adapt.includes(`| **${seam}** |`), `freehand-adapt has no row for "${seam}"`)
  }
})

test('the rules every piece keeps are the same list wherever they are written', () => {
  const [first, ...rest] = KEEPERS.map((file) => ({ file, rules: rulesIn(read(file)) }))
  assert.ok(first.rules.length >= 5, `${first.file} lists its rules`)
  for (const other of rest) assert.deepEqual(other.rules, first.rules, `${other.file} and ${first.file} list different rules`)
})

// The pages in the repo itself (the README first) point at files, at pages of the docs, at npm
// scripts and at commands. A page that names one that is gone sends a reader nowhere.
/** Every hand-written page outside the docs site. */
const REPO_PAGES = [...new Set(['README.md', 'AGENTS.md', 'CONTRIBUTING.md', 'SECURITY.md', 'script/README.md', 'brand/README.md', 'ask-agent/README.md',
  ...mdIn('docs'), ...SKILL_FILES, 'skills/apply/marks.md', 'skills/google-doc-images/README.md'])]
/** A page without its code, so an example of a link is not taken for one. */
const prose = (markdown: string): string => markdown.replace(/^```[\s\S]*?^```/gm, '').replace(/`[^`\n]*`/g, '')
/** Where a page's links and pictures point. */
const linksIn = (markdown: string): string[] => [
  ...[...prose(markdown).matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)].map((m) => m[1]),
  ...[...markdown.matchAll(/\b(?:src|srcset|href)="([^"]+)"/g)].map((m) => m[1]),
]
/** A heading's anchor, as GitHub and the docs site make it. */
const anchorOf = (heading: string): string => heading.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-')
const anchorsIn = (markdown: string): string[] => [...markdown.replace(/^```[\s\S]*?^```/gm, '').matchAll(/^#{1,6} (.+)$/gm)].map((m) => anchorOf(m[1]))

test('every link to a file in the repo, and every link within a page, goes somewhere', () => {
  for (const file of REPO_PAGES) {
    const page = read(file)
    for (const link of linksIn(page)) {
      if (/^(?:[a-z]+:|\/)/.test(link)) continue // another site, or a path on freehand.sh
      const [path, anchor] = link.split('#')
      if (!path) {
        assert.ok(anchorsIn(page).includes(anchor), `${file} links to #${anchor}, which is not one of its headings`)
        continue
      }
      assert.ok(existsSync(join(ROOT, dirname(file), decodeURIComponent(path))), `${file} links to ${path}, which isn't there`)
    }
  }
})

test('every link to the docs names a page that exists, and a heading on it', () => {
  for (const file of REPO_PAGES) {
    for (const [, path, anchor] of read(file).matchAll(/https:\/\/freehand\.sh\/docs\/([a-z0-9-]+(?:\/[a-z0-9-]+)+)\/?(?:#([a-z0-9-]+))?/g)) {
      // A page is a file, or the index of a folder (a device's hub page).
      const page = [`${path}.md`, `${path}.mdx`, `${path}/index.md`].find((p) => existsSync(join(DOCS, p)))
      assert.ok(page, `${file} links to freehand.sh/docs/${path}/, which is not a page of the docs`)
      if (anchor) assert.ok(anchorsIn(readFileSync(join(DOCS, page), 'utf8')).includes(anchor), `${file} links to #${anchor} on ${page}, which is not one of its headings`)
    }
  }
})

test('every npm script a page names is one package.json has', () => {
  const scripts = (JSON.parse(read('package.json')) as { scripts: Record<string, string> }).scripts
  // Ask Agent has a package.json of its own.
  for (const file of [...new Set([...REPO_PAGES, ...WRITTEN])].filter((f) => !f.startsWith('ask-agent/'))) {
    for (const [, name] of read(file).matchAll(/\bnpm run ([a-z][\w:-]*)/g)) assert.ok(name in scripts, `${file} says \`npm run ${name}\`, which package.json doesn't have`)
  }
})

test('every page asks for the Node that package.json asks for', () => {
  const wants = (JSON.parse(read('package.json')) as { engines: { node: string } }).engines.node.replace(/^>=/, '')
  for (const file of [...new Set([...REPO_PAGES, ...WRITTEN])].filter((f) => !f.startsWith('ask-agent/'))) {
    for (const [said, version] of read(file).matchAll(/\bNode (\d+\.\d+)\b/g)) assert.equal(version, wants, `${file} says "${said}", and package.json asks for ${wants}`)
  }
})

test('the README names every command', () => {
  const readme = read('README.md')
  for (const name of Object.keys(COMMANDS)) assert.match(readme, new RegExp('`(?:freehand )?' + name + '\\b'), `the README never mentions \`freehand ${name}\``)
})

test('the README\'s map of the repo lists what is there, and nothing that is not', () => {
  const map = /^```\n(README\.md {2,}this guide\n[\s\S]*?)^```/m.exec(read('README.md'))?.[1]
  assert.ok(map, 'the README has its map of the repo')
  // An entry is a path at the start of a line (a skill's folder is indented under skills/), then
  // what it holds; a line that starts further in carries on the entry above it.
  const entries: { path: string; says: string }[] = []
  let parent = ''
  for (const line of map.split('\n')) {
    const m = /^( {0,2})(\S+) {2,}(\S.*)$/.exec(line)
    if (!m) { if (entries.length) entries[entries.length - 1].says += ' ' + line.trim(); continue }
    if (!m[1]) parent = m[2]
    entries.push({ path: m[1] ? join(parent, m[2]) : m[2], says: m[3] })
  }
  const listed = entries.map((e) => e.path.replace(/\/$/, ''))
  for (const { path, says } of entries) {
    assert.ok(existsSync(join(ROOT, path)), `the README lists ${path}, which isn't there`)
    if (!path.endsWith('/') || path === '.github/workflows/') continue
    for (const [name] of says.matchAll(/\b[\w.-]+\.(?:ts|md|yml|py)\b/g)) assert.ok(existsSync(join(ROOT, path, name)), `the README says ${path} has ${name}, which isn't there`)
  }
  const foldersIn = (dir: string): string[] => readdirSync(join(ROOT, dir), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)
  // Not in the map: what a tool makes (node_modules, dist), and what this repo's own sends leave (freehand).
  for (const dir of foldersIn('.').filter((d) => !d.startsWith('.') && !['node_modules', 'dist', 'freehand'].includes(d))) {
    assert.ok(listed.some((p) => p === dir || p.startsWith(`${dir}/`)), `the README's map leaves out ${dir}/`)
  }
  for (const dir of Object.values(SKILLS)) assert.ok(listed.includes(`skills/${dir}`), `the README's map leaves out skills/${dir}/`)
  const workflows = entries.find((e) => e.path === '.github/workflows/')?.says ?? ''
  for (const file of readdirSync(join(ROOT, '.github/workflows'))) {
    assert.match(workflows, new RegExp(`\\b${file.replace(/\.ya?ml$/, '')}\\b`), `the README's map leaves out the workflow ${file}`)
  }
})
