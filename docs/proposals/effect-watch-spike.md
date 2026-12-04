# Spike: `freehand watch` written with Effect

A learning spike. Status: built on the branch `spike/effect-watch`, not merged, not proposed for
merging. The goal is to put today's plain TypeScript and an Effect version side by side, so you can
decide if Effect is worth it for the CLI.

Only `freehand watch` was rewritten. Behaviour is the same, with the differences listed near the end.
`src/` is untouched and has no Effect in it, so the Apps Script bundle is unaffected.

## Effect in five sentences

- An **Effect** is a *recipe* for a piece of work. Making the recipe does nothing. Something has to
  *run* it, and here that happens once, at the bottom of `cli/watch.ts`.
- The type is `Effect<Success, Error, Needs>`. It says what you get back, how it can fail, and what
  it needs from the outside (files, a clock, a "Source" of changes).
- Failures are values you can name and catch by name. They are not thrown.
- A **Layer** is a recipe for building one of the things a recipe needs. A test supplies a different
  Layer, so the code under test does not change.
- Because Effect knows when work is *stopped* (Ctrl-C, a timeout), it can promise that clean-up runs.

## What changed, file by file

Lines are as `wc -l` counts them, comments included, on `modular-pieces` and on this branch.

| File | Before | After | What happened |
|---|---|---|---|
| `cli/watcher.ts` | 158 | 226 | The four classes-with-interfaces (`Source`, `Action`, `StateStore`, `Heartbeat`) became four Effect *services* with Layers. `Watcher.check` became a function. Five error classes added. |
| `cli/watch.ts` | 192 | 266 | `fromConfig`, `fromArgs` and `main` return Effects. The `for (;;)` loop became `Effect.repeat` with a `Schedule`. `--install` and `--uninstall` use Effect's file and process tools. A `loop` function was split out so a test can run it. |
| `cli/steps.ts` | 105 | 121 | `PagesStep` and `MarksStep` became Layers. The scratch folder is made with `Effect.acquireRelease`. Git calls are typed. |
| `cli/config.ts` | 94 | 161 | Validation uses `Schema`. A `ConfigError` class holds the problem list. |
| `cli/init.ts` | | +2 lines changed | Out of scope, but it called `readConfig`, which now returns a recipe. It calls a small `readConfigAsync` instead. |
| `src/watch.ts` | 75 | 75 | Untouched. `nextStep`, `wantedFile`, `changedText` are still plain functions. |
| Tests (`cli`, `steps`, `config`) | 213 | 365 | Ported. Seven new tests (below). |
| `package.json` | | +3 deps | `effect` 3.22.5, `@effect/platform` 0.97.4, `@effect/platform-node` 0.108.4. |

The four source files went from 549 to 774 lines, 41 percent more. About a third of that is new
comments that explain Effect to the reader. The rest is real: the error classes, the layer wiring,
and Schema's workarounds.

`npm run check` passes: 92 tests (85 before; the 7 new ones are listed below).

### The tests, and the new ones

- Ported unchanged in intent: new pages run once; first check starts from now; a failed command waits
  five minutes; the alive file is not written every check; the repo is sent once per commit; a `.mark`
  without its PDF is skipped; config defaults; every config problem at once; nothing to watch.
- **New: a clean stop** (`cli/steps.test.ts`). Start a check whose command sleeps. Interrupt it.
  The scratch folder is gone, the command is dead (its process id no longer exists), and the state
  file is exactly what it was.
- **New: a real SIGTERM** (`cli/cli.test.ts`). Start `node cli/watch.ts` as a child process from a
  config, wait until its command is running, send `SIGTERM`. The same three checks hold, and the exit
  code is 0.
- **New: fakes for the ports.** A check runs with an in-memory Source, Action and StateStore. No
  files and no programs. This is the Layers idea, and the test is 15 lines.
- **New: the loop on a fake clock.** Effect has a `TestClock`. The test says "30 seconds pass" three
  times and counts checks. It takes 30 ms, not 90 seconds.
- **New: a crashing check does not end the loop.**
- **New: a folder that is not a git repo** gives a `GitError` rather than a crash.
- **New: wrong kinds of value** in the config are each named once.

## Side by side

### 1. The loop, and stopping it

Plain (today):

```ts
console.log(`watch: watching ${setup.describe}, every ${setup.everyMs / 1000} seconds.`)
for (;;) {
  try { await setup.check() } catch (e) { console.error(`watch: ${(e as Error).message}`) }
  await new Promise((r) => setTimeout(r, setup.everyMs))
}
```

There is no stop. Ctrl-C kills the process where it stands. If a check was drawing handwriting into
`/tmp/freehand-marks-abc`, that folder stays there. (The `finally` in `PagesStep` runs when the code
throws. It does not run when the process is killed.)

Effect:

```ts
export function loop<R>(setup: { check: Effect.Effect<void, CheckError, R>; everyMs: number }) {
  return setup.check.pipe(
    Effect.catchAllCause((cause) => Console.error(`watch: ${explain(cause)}`)),  // a bad check is reported
    Effect.repeat(Schedule.spaced(Duration.millis(setup.everyMs))),              // then wait, then again
    Effect.asVoid,
  )
}

// at the bottom of the file: runMain listens for SIGINT and SIGTERM and interrupts the program
NodeRuntime.runMain(main(args).pipe(Effect.provide(NodeContext.layer)))
```

`Schedule.spaced` is the "wait N seconds between checks" rule, written as data. `runMain` turns
Ctrl-C and launchd's SIGTERM into an *interrupt*. An interrupt stops the program at its next safe
point. If it is waiting, it stops now. If a check is running, the check stops too, and everything
that was *acquired* inside it is *released* first (next snippet). Nothing in the loop knows about
signals.

What I did not do: put a "finish the check, then stop" mode in. Interrupting seemed right because a
`then:` can be a long AI run. It is a one-line change if you would rather wait
(`Effect.uninterruptible` around the check).

### 2. A step with its scratch folder

Plain (today):

```ts
async run(changed: readonly Change[]): Promise<boolean> {
  const out = mkdtempSync(join(tmpdir(), 'freehand-marks-'))
  try {
    for (const { name: mark } of changed) {
      const pdf = mark.replace(/\.mark$/i, '')
      if (!existsSync(pdf)) { this.log(`watch: ${basename(mark)} has no PDF beside it yet; skipped`); continue }
      if (!freehand('marks', [pdf, '--mark', mark, '--out', join(out, basename(pdf, '.pdf'))])) return false
    }
    return !this.then || runThen(this.then, { FREEHAND_MARKS: out, /* ... */ })
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
}
```

`freehand()` and `runThen()` use `spawnSync`, which blocks the whole process until the command ends.
A signal cannot be handled while that is happening, and there is nothing to interrupt.

Effect:

```ts
export const marksStep = (then: string | null) => action((changed) => Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const out = yield* scratch('freehand-marks-')              // made here, removed when the run ends
  for (const { name: mark } of changed) {
    const pdf = mark.replace(/\.mark$/i, '')
    if (!(yield* fs.exists(pdf).pipe(Effect.orElseSucceed(() => false)))) { yield* Console.log(`watch: ${basename(mark)} has no PDF beside it yet; skipped`); continue }
    yield* freehand('marks', [pdf, '--mark', mark, '--out', join(out, basename(pdf, '.pdf'))])
  }
  if (then) yield* runThen(then, { FREEHAND_MARKS: out, /* ... */ })
}))

export function scratch(prefix: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    return yield* Effect.acquireRelease(
      fs.makeTempDirectory({ prefix }),                                     // acquire
      (dir) => fs.remove(dir, { recursive: true, force: true }).pipe(Effect.orDie),  // release
    )
  })
}
```

Read `yield*` as "do this recipe, and give me what it returns". The `try/finally` is gone. In its
place, `acquireRelease` says "making this needs undoing", and the surrounding `Effect.scoped` runs the
undo when the run finishes, fails, **or is interrupted**. The commands run through `@effect/platform`
instead of `spawnSync`, so they are not blocking. Interrupting kills the command and what it started
(Effect starts it in its own process group and kills the group).

The failure paths became part of the type: `freehand()` fails with a `StepFailed`, where before it
returned `false`.

### 3. Config validation

Plain (today):

```ts
const num = (v: unknown, name: string, fallback: number): number => {
  if (v === undefined) return fallback
  if (typeof v !== 'number' || !(v > 0)) { problems.push(`${name} should be a number above 0`); return fallback }
  return v
}
// ...and str() and list() the same way, then 
quietMinutes: num(raw.quiet_minutes, 'quiet_minutes', 3),
```

Effect, with Schema:

```ts
const above0 = (name: string) => optional(
  Schema.Number.annotations(said(`${name} should be a number above 0`))
    .pipe(Schema.filter((n) => n > 0, said(`${name} should be a number above 0`))))

const Fields = {
  drive: text('drive'),  notebooks: paths('notebooks'),  quiet_minutes: above0('quiet_minutes'),  /* ... */
}
const decoded = Schema.decodeUnknownEither(Schema.Struct(Fields), { errors: 'all' })(input)
```

The Schema says what a config *is*, in one place, and `errors: 'all'` finds every wrong value in one
pass. The plain version said it twice: once in the `WatchConfig` interface and once in the checking
code.

It was not free:

- Schema's own messages read like `Expected string, actual 3`. To keep today's friendly
  `drive should be text`, every field needs a `message` annotation (the `said(...)` calls).
- A field that may be empty (`drive:`) is a union of "text" and "null" in Schema. The union adds a
  second, unwanted message, `Expected null, actual 3`. I filter those out in `shapeProblems`. That is
  a hack, and a new contributor will wonder why it is there.
- The checks *between* fields (a repo needs a drive; the folders must exist) are not Schema's job.
  They are still hand-written, and they must run even when a value was wrong, so the problems all
  arrive together. `validParts` decodes each field alone to find the ones that were fine.

Net: shorter per field, longer overall (94 to 161 lines, including the error class and comments).
The messages are the same ones the tests check for.

### Also: the ports as Layers

Before, `new Watcher(source, action, store, quietMs, heartbeat, log)`. After:

```ts
class Source extends Context.Tag('freehand/Source')<Source, { readonly list: Effect<Change[], SourceError> }>() {}

check(quietMs).pipe(Effect.provide(Layer.mergeAll(
  folderSource(c.notebooks, c.exclude, '.note'), pagesStep(c.pages.state, c.pages.then), stateLayer(pagesState), noHeartbeat)))
```

`check` says what it needs (`Source | Action | StateStore | Heartbeat`), and the compiler stops you
if you forget one. This is dependency injection with no decorators and no container, which is what
`docs/architecture.md` ("Ports, not a framework") already did by hand with constructor arguments.
Honest comparison: the old way was as testable. The new way is more *checked* (a missing part is a type
error), and a test can swap a part without touching the others. Pages and marks need two different
Sources in one process, so the layers are provided per watcher, not once for the program. That is
normal in Effect, but a first-time reader will not guess it.

## Typed errors

Seven classes, each with a `_tag`: `StepFailed`, `GitError`, `StateError`, `SourceError`,
`HeartbeatError` (in `watcher.ts`), `ConfigError` and `UsageError`.

```ts
export class GitError extends Data.TaggedError('GitError')<{ repo: string; reason: string }> {
  get message(): string { return `git failed in ${this.repo}: ${this.reason}` }
}
```

What this bought: `checkAt` returns `Effect<CheckResult, StateError | SourceError | HeartbeatError, ...>`.
Hover over it and you see every way a check can fail. A failed *step* is handled inside (it becomes
the `'failed'` result and a retry later), so it is not in that list. Before, `check` could throw
anything, and `fromConfig` caught everything with one `catch`.

What it cost: `catch (e) { (e as Error).message }` is now seven small classes. Most of them are only
ever printed.

## What got simpler

- **The stop.** A few lines of intent (`acquireRelease`, `Effect.scoped`, `runMain`) replace what would
  otherwise be a hand-built stop flag, signal handlers, an `AbortSignal` passed to every `spawn`, and
  cleanup that is run from the signal handler. That plain version is about 30 lines and I did not
  build it, so treat that number as an estimate.
- **Testing time.** `TestClock` is a real win. The loop test runs in 30 ms.
- **Testing the stop.** Interrupting a fiber in a test is one line.
- **The wait.** `Schedule.spaced(...)` is clearer than `setTimeout` inside a `for`.
- **Seeing what can fail.** The error list is in the type.

## What got harder

- **More code, and more to read.** 41 percent more lines in the four files, and each line says more.
- **The silent no-op.** `readConfig(file)` with nobody running it does nothing, and TypeScript does
  not warn. `cli/init.ts` called it as a statement, and after the change it would have checked
  nothing and said nothing. I caught it by searching for callers. `readConfigAsync` is the fix, and
  the risk stays for every future caller.
- **Stack traces.** A failure deep in a `yield*` chain gives a trace through Effect's internals.
- **Types are big.** `Effect.Effect<CheckResult, CheckError, Source | Action | StateStore | Heartbeat>`
  is a normal type here.
- **Two worlds.** `freehand.ts` (the wrapper that starts every subcommand) and `init.ts` are still plain.
  `freehand watch` runs the Effect program in a child process through `spawnSync`, which does not pass
  SIGTERM on. So `kill <pid of the freehand wrapper>` does not stop the child cleanly. Ctrl-C in a
  terminal works, because the terminal sends it to both. launchd runs `cli/watch.ts` directly, so it
  is fine. This is not fixed.

## What a new contributor would need to learn

1. `Effect<A, E, R>`: a recipe, with a result, an error and needs.
2. `Effect.gen` and `yield*`. It looks like `async`/`await`, and it is *not* a Promise.
3. That nothing happens until a runner runs it.
4. `pipe` and the combinators: `map`, `flatMap`, `catchAll`, `mapError`, `either`, `provide`.
5. `Context.Tag` and `Layer`: services and how to build them.
6. `Scope`, `acquireRelease`, and what interruption means.
7. `Schema`, if they touch config.
8. The names. `Effect.try`, `Effect.orElseSucceed`, `Effect.orDie`, `Effect.either`, `Effect.scoped`.

Item 1 to 3 is a day. Items 4 to 6 are a week of reading before it feels natural. The Effect
documentation is good, but there is a lot of it, and it changes between major versions (see below).

## The cost

### Dependencies

`effect`, `@effect/platform`, `@effect/platform-node`, pinned exactly. npm also installs
`@effect/platform-node`'s *peer* dependencies, which is where most of the extra packages come from.

| | Size on disk |
|---|---|
| `node_modules/effect` | 33 MB |
| `node_modules/@effect/platform` | 21 MB |
| `@effect/platform-node` and `-shared` | 2 MB |
| `@effect/cluster`, `experimental`, `rpc`, `sql`, `workflow` (peers, never used here) | 7 MB |
| 45 new entries in the lockfile, including `undici`, `ws`, `fast-check`, `@parcel/watcher` binaries (only this computer's are installed) | **about 75 MB installed** |

Whole `node_modules` is now about 470 MB, so this is under a fifth of it. Most of the 75 MB is never
loaded: Node reads only the files it imports. A user who installs `freehand` from npm still downloads
all of it.

### Start-up time

`node cli/freehand.ts watch --config <temp config> --status`, 30 runs in a `time` loop, three rounds
each (`hyperfine` is not installed). Node 24.12, Apple silicon.

| | Per run |
|---|---|
| Before, `freehand watch --status` | **118 ms** (`cli/watch.ts` run directly: 68 ms) |
| After, first version (`import ... from 'effect'`) | 340 ms (direct: 295 ms) |
| After, importing module by module (`effect/Effect`) | **256 ms** (direct: 207 ms) |

So roughly 2.2 times as slow, +138 ms. The `'effect'` entry point loads the whole library, and
importing the modules one by one saved about 85 ms. Of what remains, `effect` core is about 45 ms,
`Schema` 40 ms, the platform and Node layers about 40 ms.

Does it matter? The long-running `freehand watch` pays it once. The launch agent (`--install`) starts
a new process every minute, so it pays 0.14 seconds of extra CPU a minute. Nobody will notice. A
`freehand watch --status` typed at a prompt goes from instant to nearly instant. If the *other*
subcommands ever move to Effect, the same cost lands on `freehand --version`, so it would need more care.

## Behaviour differences

- A clean stop exits 0. Before, Ctrl-C ended the process with 130.
- The "command failed" line now says why: `watch: the command failed: exited 3; trying again in 5
  minutes.`
- `then:` commands and `freehand` sub-commands run in their own process group. A Ctrl-C at the terminal
  now reaches only the watcher, which stops them itself and waits for them to end. Before, the terminal
  sent Ctrl-C to everything at once, and nothing cleaned up. (The test sends SIGTERM. SIGINT goes
  through the same handler, but I did not test it separately.)
- `--install` and `--uninstall` were rewritten to use Effect's file and process calls. **I did not run
  them** (as instructed, so as not to touch the real launch agent). They type-check, and
  `launchAgent()` (the plist text) is unchanged and its test passes. Treat them as unverified.
- `PagesStep` was ported, but not run against `freehand pages`: there is no test for it before or after
  (it needs Python and a notebook).

## Recommendation

**Do not adopt Effect for the CLI.** Most commands are a script run with arguments, and Effect would
add 140 ms of start-up, a heavy dependency tree and a learning curve to code that does not need any of
it.

**For the watcher alone it is defensible, but not a clear win today.** The clean stop is real, and
the fake-clock and fake-ports tests are nicer than what exists. But a plain-TypeScript stop, with an
`AbortController`, asynchronous `spawn` and a signal handler, gets most of that for roughly 30 lines
and no dependency. I would adopt Effect for the watcher only if it is going to grow (several
long-running steps at once, retries with back-off, agents that run for many minutes). If it stays the
size it is, stay plain and take the three small ideas from this spike: stop `spawnSync`, make the
state-saving and scratch folders stop-safe, and give failures names.

One more thing to know before deciding: Effect 4 is out (`effect@4.2.0` is `latest` on npm as I write).
It merges `@effect/platform` into `effect` itself and changes several APIs. This spike uses 3.22.5,
which is what most current documentation and examples are written for. A move to 4 would be a rewrite
of the parts that touch the platform.

## Running it

```
git checkout spike/effect-watch && npm ci && npm run check
node cli/freehand.ts watch --config <a config> --once      # works as before
node cli/freehand.ts watch <folder> --run 'sleep 60' --quiet 0   # then Ctrl-C
```
