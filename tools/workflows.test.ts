/**
 * The workflows stay hard to turn against the people who use them. A workflow runs other people's
 * code (actions, npm packages) beside a token that can write to a repo, publish to npm or sign in to
 * Google, so each rule here closes one way for that code to reach the token. SECURITY.md says why;
 * this file keeps it true.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'

const ROOT = join(import.meta.dirname, '..')
const DIR = join(ROOT, '.github/workflows')

interface Step { name?: string; uses?: string; run?: string; with?: Record<string, unknown>; env?: Record<string, unknown> }
interface Job { uses?: string; secrets?: unknown; permissions?: Record<string, string>; environment?: string; steps?: Step[] }
interface Workflow { on: Record<string, unknown> | string | string[]; permissions?: Record<string, string>; jobs: Record<string, Job> }

const FILES = readdirSync(DIR).filter((f) => f.endsWith('.yml')).sort()
const text = (file: string): string => readFileSync(join(DIR, file), 'utf8')
const workflows: [string, Workflow][] = FILES.map((f) => [f, parse(text(f)) as Workflow])
const jobs = (): [string, Job][] => workflows.flatMap(([f, w]) => Object.entries(w.jobs).map(([id, job]): [string, Job] => [`${f} ${id}`, job]))
const steps = (): [string, Step][] => jobs().flatMap(([where, job]) => (job.steps || []).map((s, i): [string, Step] => [`${where} step ${i + 1}`, s]))
/** A job's rights: its own, else the workflow's. `undefined` is whatever the repo or the caller gives. */
const rights = (file: string, job: Job): Record<string, string> | undefined => job.permissions ?? workflows.find(([f]) => f === file)![1].permissions
const writes = (p: Record<string, string> | undefined): boolean => !p || Object.values(p).includes('write')

test('there are workflows to check', () => {
  assert.ok(FILES.length >= 7, FILES.join(', '))
})

test('every action is pinned to an exact commit, with its version beside it', () => {
  for (const file of FILES) {
    for (const line of text(file).split('\n')) {
      const uses = /^\s*(?:-\s*)?uses:\s*(\S+)(.*)$/.exec(line)
      if (!uses || uses[1].startsWith('./')) continue // a workflow in this repo runs at this very commit
      assert.match(uses[1], /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/, `${file}: ${uses[1]} names a tag or branch, which can be moved; name the commit`)
      assert.match(uses[2], /^\s+# v\d+\.\d+\.\d+$/, `${file}: ${uses[1]} needs "# v1.2.3" after it, so a person (and Dependabot) can tell the version`)
    }
  }
})

test('no workflow is started by something an outsider controls with rights attached', () => {
  for (const [file, w] of workflows) {
    const on = typeof w.on === 'string' ? [w.on] : Array.isArray(w.on) ? w.on : Object.keys(w.on)
    for (const trigger of ['pull_request_target', 'workflow_run', 'issue_comment', 'issues', 'discussion', 'discussion_comment']) {
      assert.ok(!on.includes(trigger), `${file} runs on ${trigger}`)
    }
  }
})

/** The one workflow whose rights are the caller's to give: keyless Google sign-in needs id-token, a key does not. */
const CALLER_DECIDES = ['read-notebooks.yml read']

test('every job says the most it may do', () => {
  for (const [file, w] of workflows) {
    for (const [id, job] of Object.entries(w.jobs)) {
      if (CALLER_DECIDES.includes(`${file} ${id}`)) continue
      assert.ok(rights(file, job), `${file} ${id} has no permissions:, so it gets whatever the repo's default is`)
    }
  }
  for (const where of CALLER_DECIDES) assert.ok(jobs().some(([w]) => w === where), `${where} is gone: take it off the list`)
})

test('a checkout never leaves its token on disk for later steps to read', () => {
  const checkouts = steps().filter(([, s]) => s.uses?.startsWith('actions/checkout@'))
  assert.ok(checkouts.length >= 8)
  for (const [where, s] of checkouts) assert.equal(s.with?.['persist-credentials'], false, `${where}: add persist-credentials: false`)
})

test('packages are installed from the lockfile, and their own install scripts never run', () => {
  let installs = 0
  for (const [where, s] of steps()) {
    for (const command of (s.run || '').split(/\n|&&|;|\|\|/).map((c) => c.trim().replace(/^\(/, ''))) {
      if (/\bnpm (install|i|add)\b/.test(command)) {
        assert.match(command, /^npm install -g @?[\w./-]+@\d+\.\d+\.\d+$/, `${where}: "${command}" must name one exact version (and everything else comes from npm ci)`)
      }
      if (/\bnpm (--prefix \S+ )?ci\b/.test(command)) {
        installs++
        assert.match(command, /--ignore-scripts/, `${where}: "${command}" needs --ignore-scripts`)
      }
      if (/\bnpx\b/.test(command)) assert.match(command, /\bnpx --no-install\b/, `${where}: "${command}" could download a package; use npx --no-install`)
      assert.doesNotMatch(command, /\b(curl|wget)\b.*\|\s*(ba)?sh\b/, `${where}: never pipe a download into a shell`)
    }
  }
  assert.ok(installs >= 6)
})

test('nothing is pasted into a shell script: values reach a step through env', () => {
  for (const [where, s] of steps()) assert.doesNotMatch(s.run || '', /\$\{\{/, `${where}: move the \${{ }} into env: and use the variable`)
})

test('secrets are passed by name, never all at once, and only to the step that uses them', () => {
  for (const [where, job] of jobs()) assert.notEqual(job.secrets, 'inherit', `${where} passes every secret`)
  for (const [file, w] of workflows) {
    const raw = text(file)
    // A job-level or workflow-level env: holding a secret puts it in every step's reach.
    for (const [id, job] of Object.entries(w.jobs)) {
      const env = (job as { env?: Record<string, unknown> }).env || {}
      for (const [k, v] of Object.entries(env)) assert.doesNotMatch(String(v), /secrets\./, `${file} ${id}: ${k} is a secret in the job's env; give it to one step`)
    }
    assert.doesNotMatch(raw.split(/^jobs:/m)[0], /^env:[\s\S]*secrets\./m, `${file}: a secret in the workflow's env`)
  }
})

test('a job that can publish runs no code from the repo or from a package', () => {
  for (const file of ['release.yml', 'ask-agent-release.yml']) {
    const w = workflows.find(([f]) => f === file)![1]
    assert.deepEqual(w.permissions, {}, `${file} starts from no rights at all`)
    const publishers = Object.entries(w.jobs).filter(([, job]) => writes(rights(file, job)))
    assert.ok(publishers.length >= 1, `${file} has a job that publishes`)
    for (const [id, job] of publishers) {
      for (const s of job.steps || []) {
        assert.ok(!s.uses?.startsWith('actions/checkout@'), `${file} ${id} checks the repo out`)
        assert.doesNotMatch(s.run || '', /\bnpm (ci|run|test|install|exec)\b|\bnpx\b|\bnode \S|\bbash \S/, `${file} ${id} runs code: ${s.name || s.run}`)
      }
    }
    const builders = Object.entries(w.jobs).filter(([, job]) => !writes(rights(file, job)))
    assert.ok(builders.some(([, job]) => (job.steps || []).some((s) => /\bnpm ci\b/.test(s.run || ''))), `${file} builds in a job with no rights`)
  }
  const npm = workflows.find(([f]) => f === 'release.yml')![1].jobs.npm
  assert.deepEqual(npm.permissions, { 'id-token': 'write' }, 'the npm job can prove who it is, and nothing else')
  assert.equal(npm.environment, 'npm', 'publishing waits for approval in the npm environment')
})

test('npm publish is given a file, in a way npm can only read as a file', () => {
  const publishes = steps().flatMap(([where, s]) => (s.run || '').split('\n').filter((l) => /^\s*npm publish\b/.test(l)).map((l): [string, string] => [where, l.trim()]))
  assert.equal(publishes.length, 1)
  // A bare "release/x.tgz" is npm's shorthand for a GitHub repo (owner/name), and it goes looking for one.
  for (const [where, line] of publishes) assert.match(line, /^npm publish "(\.\/|\$RUNNER_TEMP\/)[^"]+\.tgz" --access public$/, `${where}: ${line}`)
})

test("the shared workflows run Freehand's scripts from the commit they came from, never from a branch", () => {
  for (const file of ['send-to-paper.yml', 'read-notebooks.yml']) {
    const w = parse(text(file)) as { on: { workflow_call: { inputs: Record<string, { default?: unknown }> } } }
    assert.equal(w.on.workflow_call.inputs['freehand-ref'].default, '', `${file}: freehand-ref has no default of its own`)
    assert.equal(w.on.workflow_call.inputs['freehand-repo'].default, '', `${file}: freehand-repo has no default of its own`)
    assert.match(text(file), /REF: \$\{\{ inputs\.freehand-ref \|\| job\.workflow_sha \}\}/, file)
    assert.match(text(file), /REPO: \$\{\{ inputs\.freehand-repo \|\| job\.workflow_repository \}\}/, file)
  }
})

test('Dependabot watches the actions and every lockfile', () => {
  const config = parse(readFileSync(join(ROOT, '.github/dependabot.yml'), 'utf8')) as { updates: { 'package-ecosystem': string; directory: string; cooldown?: { 'default-days'?: number } }[] }
  const watched = config.updates.map((u) => `${u['package-ecosystem']} ${u.directory}`).sort()
  const lockfiles = ['', 'docs-site', 'ask-agent'].filter((d) => existsSync(join(ROOT, d, 'package-lock.json'))).map((d) => `npm /${d}`)
  assert.deepEqual(watched, ['github-actions /', ...lockfiles].sort())
  for (const u of config.updates) assert.ok((u.cooldown?.['default-days'] ?? 0) >= 7, `${u.directory}: wait a week before taking a new release`)
})

test('every package is an exact version from the npm registry, with its checksum', () => {
  for (const dir of ['', 'docs-site', 'ask-agent']) {
    const lock = JSON.parse(readFileSync(join(ROOT, dir, 'package-lock.json'), 'utf8')) as { packages: Record<string, { resolved?: string; integrity?: string; link?: boolean }> }
    for (const [name, p] of Object.entries(lock.packages)) {
      if (!name || p.link || !p.resolved) continue
      assert.match(p.resolved, /^https:\/\/registry\.npmjs\.org\//, `${dir || '.'}: ${name} comes from ${p.resolved}`)
      assert.match(p.integrity || '', /^sha512-/, `${dir || '.'}: ${name} has no checksum`)
    }
  }
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { dependencies: Record<string, string>; devDependencies: Record<string, string> }
  for (const [name, range] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })) {
    assert.match(range, /^\d+\.\d+\.\d+$/, `package.json: ${name} is "${range}"; name one exact version`)
  }
})
