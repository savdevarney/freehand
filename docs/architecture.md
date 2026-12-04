# How Freehand's pieces fit, and where it's going

Freehand started as one setup: a Supernote, one Google account, one git repo of notes. This page
splits it into pieces that can be put together differently: another device, another cloud, notes
that aren't in git, a laptop that's on or off. It says what's built, what each piece is for, and
what comes next.

## Three loops

1. **Send:** something to read or edit (a Google Doc, markdown, a web article) becomes a PDF in the
   device's folder.
2. **Notice:** new notebook pages and marks sync back, and something starts reading them.
3. **Read and apply:** an AI reads the pages and marks, and files notes or applies edits.

Every job in those loops has the same three parts, and each part can run in more than one place:

| Part | What it is | Where it can run |
|---|---|---|
| **Notice** | what changed, and when | Drive's change list (the freehand script) · a synced folder on disk (`freehand watch`) · a git push (Send to paper) |
| **Run** | the work: render, read a notebook, read marks | your computer (the `freehand` CLI) · a GitHub runner · any hosted service you call with a URL |
| **Deliver** | where the result goes | the device's folder in Drive · a git repo · a plain folder (an Obsidian vault, say) · a Google Doc |

## Where things must run

**Only in Google, in the freehand script** (Apps Script, running as you):

- **Sending a Google Doc.** The script copies the Doc, lays it out, resizes its images and uses
  Google's own PDF export. The Docs API can't resize images already in a Doc, so no outside tool can
  do this (`docs/connectors.md`).
- **Images in Docs** (google-doc-images). Images inserted through Google's APIs show as broken boxes.
- **The Freehand panel in Docs.**
- **Anything that must happen while every computer is off.** The script's every-minute trigger is
  the one part of Freehand that's always on, at no cost.

**Anywhere Node runs, with Python as a detail:** everything else. Rendering markdown, clipping articles, reading
notebooks and marks, and deciding what Send to paper should send are all plain scripts. Apps Script
can't run them (no Node, Python or Chromium, and six minutes a run), which is why the script hands
that work to a GitHub workflow today.

**Python stays where it earns its place.** Reading Supernote files uses supernotelib, a Python
library whose maintainers follow the device's format changes. The commands that need it (`pages`,
`marks`, `fetch`) print JSON, so nothing calling them knows what language they are; each script
declares its own dependencies, and with uv installed it just runs. A TypeScript reader replaces it
only when there's a reason: reading notebooks on the device itself (Ask Agent), or a Node-only install.

## The pieces

| Piece | What's in it | Status |
|---|---|---|
| **`src/`**, the shared rules | `core.ts`: names, rounds, the page, the record, the tag line. `watch.ts`: the watcher's rules. Pure functions that run unchanged in Apps Script and in Node. | built |
| **`freehand` CLI** (`cli/`) | One command over the existing scripts: `render`, `clip`, `paper`, `watch`, `fetch`, `pages`, `marks`, `add-repo`, `check-settings`. Each passes your arguments straight through. | built (this page's first step) |
| **`freehand watch`** | The watcher on your computer (below). | built |
| **The freehand script** (`script/`) | Doc sending, the panel, the inbox, the watcher, and placing what Send to paper renders. | built |
| **Send to paper** (`.github/workflows/send-to-paper.yml`) | A repo's `paper.yml` goes to the device on every push, with no computer on. | built |
| **Skills** (`skills/`) | How an AI uses all of the above. | built |
| **Ask Agent** (`ask-agent/`) | The Supernote plugin. | built |
| **Placing files from the CLI** | `freehand paper` and `render` saving straight into the device's folder on disk, following the same rules as the script (names, rounds, keeping a marked copy). Needs those rules moved from `script/paper.ts` into `src/`. | next |
| **A Supernote reader in TypeScript** | The `.note` and `.mark` formats read without Python, checked page for page against supernotelib before the Python is retired. Lets Ask Agent read notebooks on the device. | next |
| **Releases** (`release.yml`) | A tag `v<version>` publishes every piece: the CLI as an installable package (built to `dist/`, because Node won't run `.ts` inside `node_modules`), both Apps Scripts to paste, and the shared workflows at that tag. | built |
| **Installing as a user** (`deploy-script.yml`, `script/install.example.yml`) | Anyone's own repo installs a named release into their Google account with clasp. Freehand's repo deploys nobody's script, its maintainer's included. | built |
| **More packaging** | The CLI on the npm registry; the skills as a Claude Code plugin; a local MCP server over the CLI; a check that a caller's `uses: …@ref` and `freehand-ref` match. | later |
| **A hosted service** | One place that receives a repo's push and writes to your Drive, instead of the script pulling with a token per owner. It would hold access to your Google account, which nothing in Freehand does today. | undecided |

## The watcher

A watcher **notices** changes, **decides** when to act, and **acts**. The decision is shared
(`src/watch.ts`): only `.note` and `.mark` files count, never the device's conflict copies or
excluded names, and nothing happens until the folder has been quiet for a few minutes, so a sync
still uploading isn't read half-done. What notices and what acts differ:

| | The freehand script | `freehand watch` on your computer |
|---|---|---|
| **Notices** | asks Drive what changed since `LAST_SEEN` | lists the synced folders on disk every 30 seconds (polling, because a sync app's file events are unreliable and are lost while a laptop sleeps) |
| **Acts** | starts a GitHub workflow (`TARGET` github), or POSTs to any URL (`TARGET` url, `WATCH_URL`) | runs your command, with `FREEHAND_CHANGED` (the paths) in its environment |
| **Needs** | a GitHub token, or a URL | nothing: no token, and your notebooks never leave your computer |
| **Runs when** | always | while the computer is on (`--install` adds a macOS launch agent that checks every minute) |

**Next for the watcher:** [proposals/start-local.md](proposals/start-local.md). `freehand watch` reads a config file and runs both directions on one computer, so a first install needs no Apps Script, GitHub or tokens.

**Both at once, without reading anything twice.** Give `freehand watch` your inbox folder with
`--alive`, and it keeps a small `freehand-watcher.json` there. While that file is fresh (written in
the last ten minutes), the script only moves its `LAST_SEEN` on and leaves the reading to the
computer. Once it goes stale (the laptop is asleep or off), the script takes over again.

```sh
freehand watch ~/Google\ Drive/My\ Drive/Supernote/Note --alive ~/Google\ Drive/My\ Drive/freehand/inbox \
  --run 'freehand pages --state ~/notes/freehand/pages scan $(echo "$FREEHAND_CHANGED" | jq -r ".[] | select(endswith(\".note\"))")' --install
```

## Ports, not a framework

Each part is a small interface: `Source` (notice), `Action` (act), `StateStore` and `Heartbeat` in
`cli/watch.ts`, wired together in one place (`main()`). Tests and other setups pass their own. There's
no dependency-injection container: Freehand's TypeScript runs by Node stripping its types, which
rules out decorators and constructor parameter properties, and a handful of interfaces wired by hand
doesn't need one. If the pieces grow past that, a container can wire them without changing them.

The same ports come next for sending: a **Store** (a Drive folder in the script, a folder on disk
in the CLI) with the placement rules shared in `src/`, and a **device profile** (page size, file
formats) as data instead of the Supernote-shaped `PAGE`.
