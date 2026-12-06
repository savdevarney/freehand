/**
 * Skills, docs and commands stay in step. A skill is the recipe an agent follows and a guide is the
 * same recipe for a person; both may only name commands and options the `freehand` command has.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { COMMANDS } from '../cli/freehand.ts'
import { SKILLS } from '../cli/skill-list.ts'
import { calls, codeIn, commandsIn, headerNotes, skills } from '../docs-site/scripts/reference.ts'

const ROOT = join(import.meta.dirname, '..')
const DOCS = join(ROOT, 'docs-site/src/content/docs')
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8')
const mdIn = (dir: string): string[] => readdirSync(join(ROOT, dir)).filter((f) => /\.mdx?$/.test(f)).map((f) => join(dir, f))

const SKILL_FILES = Object.values(SKILLS).map((dir) => `skills/${dir}/SKILL.md`)
/** What a person learns from: the tutorials and the guides. */
const TAUGHT = [...mdIn('docs-site/src/content/docs/tutorials'), ...mdIn('docs-site/src/content/docs/how-to')]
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
