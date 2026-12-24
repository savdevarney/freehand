<picture><source media="(prefers-color-scheme: dark)" srcset="brand/freehand-mark-dark.svg"><img src="brand/freehand-mark.svg" alt="Freehand" width="48"></picture>

# Contributing to Freehand

Thank you for wanting to. Freehand is small on purpose: one loop, out to paper and back, with a few
seams where other devices, formats and places plug in. Most useful contributions are a new piece at
one of those seams.

**Start here:** [docs/extending.md](docs/extending.md) lists the seams, what each piece must keep,
and the open work, including the first big one: a device profile, so a second e-ink device is one
file. [docs/architecture.md](docs/architecture.md) says where each part runs and why.

## Set up

You need Node 22.18 or later.

```sh
git clone https://github.com/savdevarney/freehand && cd freehand
npm ci
npx playwright install chromium   # the markdown renderer prints with it (or with your Chrome or Edge)
npm run check                     # types, the built Apps Script is current, every test
node cli/freehand.ts              # the command, run from source
```

Everyone here follows the [code of conduct](CODE_OF_CONDUCT.md).

## Make a change

1. **Open an issue first** for anything bigger than a fix, so two people don't build the same thing.
2. **Keep the loop's rules** ([docs/extending.md](docs/extending.md), "What every piece keeps").
3. **New behaviour in new files,** picked by a setting, rather than rewriting shared ones.
4. **Tests beside the code** (`*.test.ts`, run by Node's own test runner). Pure rules go in `src/`,
   where both the Apps Script and the command use them.
5. **If you touch `script/` or `src/`,** run `npm run build` so `script/dist/` is current; `npm run check` fails if it isn't.
   **If you touch a command, the watch config's schema or the docs' reference,** run `npm run docs:generate` and commit what it writes: the docs' commands and config pages are made from the code, and `npm run check` fails if they're stale.
6. **Try it on a real device** when it touches paper: send a proof, mark it, tick Done, sync, apply.
   Write what you learned in [docs/connectors.md](docs/connectors.md), with the date.

## How things are written here

- **TypeScript** that Node runs by stripping types: no enums, decorators, namespaces or constructor
  parameter properties. Small interfaces wired by hand, no framework.
- **Comments say why,** not what.
- **Docs and messages in plain words:** short sentences, active voice, no jargon a reader would have
  to look up. Say what something does for the person using it.
- **Commits:** one change each, in the imperative (`feat: …`, `fix: …`, `docs: …`).

## Your pull request

The checks on a pull request from a fork wait until the maintainer starts them, so a first run can
take a little while. The pull request form asks why, what changed and how you checked it; a change
that touches paper says what you saw on a device.

## Requests

What Freehand works with next comes from requests: the issue form "Request a device, app or agent" (`.github/ISSUE_TEMPLATE/request.yml`). The most thumbs-up go first, and sponsors' requests go to the front.

## Releases

A tag `v<version>` that matches `package.json` publishes every piece (`.github/workflows/release.yml`).
The same workflow publishes that version to npm as `@savdevarney/freehand`, through npm's trusted publishing (no token).
Ask Agent has its own tags (`ask-agent-v<version>`); see [ask-agent/README.md](ask-agent/README.md).

## Security

[SECURITY.md](SECURITY.md) says how to report a problem and how a release is kept safe. The rules
for workflows are tests (`tools/workflows.test.ts`): every action pinned to a commit, packages
installed without their install scripts, no code run in a job that can publish, secrets given to one
step. Dependabot offers updates to actions and packages; Claude Code's version in
`read-notebooks.yml` is the one pin it can't see, so move that by hand.

## Privacy

Freehand handles people's handwriting. Never add anything that keeps a picture of a page, sends
pages anywhere the person didn't choose, or puts what a page says into state or logs.
