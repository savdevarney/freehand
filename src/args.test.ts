import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readArgs, UsageError } from './args.ts'

const spec = { valued: ['--title', '--repo'], flags: ['--plan', '--copy'] }

test('options, flags and what is named without one', () => {
  const a = readArgs(['notes.md', '--title', 'A plan', '--copy', 'more.md', '--repo', 'a', '--repo=b'], spec)
  assert.deepEqual([a.opt('--title'), a.has('--copy'), a.has('--plan'), a.opt('--page')], ['A plan', true, false, undefined])
  assert.deepEqual(a.rest, ['notes.md', 'more.md'])
  assert.deepEqual(a.all('--repo'), ['a', 'b'])
  assert.equal(a.opt('--repo'), 'b')
})

test('--help and -h are known to every command', () => {
  assert.equal(readArgs(['-h'], {}).has('--help'), true)
  assert.equal(readArgs(['--help'], spec).has('--help'), true)
})

test('an option the command does not have stops it, and says which was meant', () => {
  assert.throws(() => readArgs(['--paln'], spec), (e) => e instanceof UsageError && e.message === 'there is no --paln option: did you mean --plan?')
  assert.throws(() => readArgs(['--frobnicate'], spec), (e) => e instanceof UsageError && e.message === 'there is no --frobnicate option')
  assert.throws(() => readArgs(['-x'], spec), UsageError)
})

test('a valued option needs its value, and a flag takes none', () => {
  assert.throws(() => readArgs(['--title'], spec), /--title needs a value after it/)
  assert.throws(() => readArgs(['--title', '--plan'], spec), /--title needs a value after it/)
  assert.throws(() => readArgs(['--plan=yes'], spec), /--plan takes no value/)
})
