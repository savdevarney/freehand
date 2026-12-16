<picture><source media="(prefers-color-scheme: dark)" srcset="../brand/freehand-mark-dark.svg"><img src="../brand/freehand-mark.svg" alt="Freehand" width="48"></picture>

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
| **Deliver** | where the result goes | the tablet's folder in Drive · a git repo · a plain folder (an Obsidian vault, say) · a Google Doc |

## Where things must run

**Only in Google, in the freehand script** (Apps Script, running as you):

- **Sending a Google Doc.** The script copies the Doc, lays it out, resizes its images and uses
  Google's own PDF export. The Docs API can't resize images already in a Doc, so no outside tool can
  do this (`docs/connectors.md`).
- **Images in Docs** (google-doc-images). Images inserted through Google's APIs show as broken boxes.
- **The Freehand panel in Docs.**
- **Anything that must happen while every computer is off.** The script's every-minute trigger is
  the one part of Freehand that's always on, at no cost.

**Anywhere Node runs:** everything else. Rendering markdown, clipping articles, reading
notebooks and marks, and deciding what Send to paper should send are all plain scripts. Apps Script
can't run them (no Node or Chromium, and six minutes a run), which is why the script hands
that work to a GitHub workflow today.

**One reader per device, and everything after it shared.** A tablet's files are read by one small
folder in `src/devices/` (`supernote/` today), behind the interface in `src/devices/device.ts`: a
notebook's pages, and the ink on a PDF's pages, as plain pictures. The page tracker
(`src/ink/pages.ts`) and the marks reader (`src/ink/marks.ts`, with pdf.js for the PDF's own page
and words) work on those and never see a tablet's format. The Supernote reader follows
supernotelib, the Python library Freehand read with at first, and was checked against it page for
page before the Python was retired: the same pictures to the pixel, the same fingerprints, the same text.

## The pieces

| Piece | What's in it | Status |
|---|---|---|
| **`src/`**, the shared rules | `core.ts`: names, rounds, the page, the record, the tag line. `watch.ts`: the watcher's rules. Pure functions that run unchanged in Apps Script and in Node. | built |
| **`freehand` CLI** (`cli/`) | One command over the existing scripts: `render`, `clip`, `paper`, `watch`, `init`, `fetch`, `pages`, `marks`, `add-repo`, `check-settings`. Each passes your arguments straight through. `init` writes the config for `watch` and sends a test page. | built (this page's first step) |
| **`freehand watch`** | The watcher on your computer (below). | built |
| **The freehand script** (`script/`) | Doc sending, the panel, the inbox, the watcher, and placing what Send to paper renders. | built |
| **Send to paper** (`.github/workflows/send-to-paper.yml`) | A repo's `paper.yml` goes to the tablet on every push, with no computer on. | built |
| **Skills** (`skills/`) | How an AI uses all of the above. | built |
| **Ask Agent** (`ask-agent/`) | The Supernote plugin. | built |
| **Placing files from the CLI** | `freehand paper` and `render` saving straight into the tablet's folder on disk, following the same rules as the script (names, rounds, keeping a marked copy). Needs those rules moved from `script/paper.ts` into `src/`. | next |
| **A Supernote reader in TypeScript** (`src/devices/supernote/`) | The `.note` and `.mark` formats read on Node alone, so installing Freehand is all `pages`, `marks` and `fetch` need. | built |
| **Reading notebooks on the tablet** | Ask Agent reading a notebook's pages on the Supernote itself. The reader is TypeScript now, but leans on Node's zlib and crypto, which the plugin doesn't have. | next |
| **Releases** (`release.yml`) | A tag `v<version>` publishes every piece: the CLI as an installable package (built to `dist/`, because Node won't run `.ts` inside `node_modules`), both Apps Scripts to paste, and the shared workflows at that tag. | built |
| **Installing as a user** (`deploy-script.yml`, `script/install.example.yml`) | Anyone's own repo installs a named release into their Google account with clasp. Freehand's repo deploys nobody's script, its maintainer's included. | built |
| **More packaging** | The CLI on the npm registry; the skills as a Claude Code plugin; a local MCP server over the CLI; a check that a caller's `uses: …@ref` and `freehand-ref` match. | later |
| **A hosted service** | One place that receives a repo's push and writes to your Drive, instead of the script pulling with a token per owner. It would hold access to your Google account, which nothing in Freehand does today. | undecided |

## The watcher

A watcher **notices** changes, **decides** when to act, and **acts**. The decision is shared
(`src/watch.ts`): only the tablet's own ink files count (a Supernote's `.note` and `.mark`), never the Supernote's conflict copies or
excluded names, and nothing happens until the folder has been quiet for a few minutes, so a sync
still uploading isn't read half-done. What notices and what acts differ:

| | The freehand script | `freehand watch` on your computer |
|---|---|---|
| **Notices** | asks Drive what changed since `LAST_SEEN` | lists the synced folders on disk every 30 seconds (polling, because a sync app's file events are unreliable and are lost while a laptop sleeps) |
| **Acts** | starts a GitHub workflow (`TARGET` github), or POSTs to any URL (`TARGET` url, `WATCH_URL`) | from a config: records new pages and draws marks, then runs your `then:`; sends a repo's paper when its commit moves on. Or one `--run` command for any change. |
| **Needs** | a GitHub token, or a URL | nothing: no token, and your notebooks never leave your computer |
| **Runs when** | always | while the computer is on (`--install` adds a macOS launch agent that checks every minute) |

**Both directions on one computer** ([proposals/start-local.md](proposals/start-local.md)).
`freehand watch` reads `~/.freehand/config.yml` (`cli/config.ts` lists what goes in it), so a
first install needs no Apps Script, GitHub or tokens:

```yaml
drive: ~/Library/CloudStorage/GoogleDrive-<account>/My Drive
notebooks: [Supernote/Note]                 # new pages: freehand pages scan, then `then:`
marks: [Supernote/Document/study]           # new marks: freehand marks, then `then:`
repos: [~/notes]                            # a new commit: freehand paper --place
on:
  pages: {state: ~/notes/freehand/pages, then: claude -p "read my new pages in $FREEHAND_PAGES"}
```

A repo under `repos:` is sent from the laptop on each new commit, unless it has the Send to paper
workflow, which then sends it. The PDFs go straight into the tablet's folders on disk, by the same
rules the script uses in Drive (`src/place.ts`). One of those rules is that sending the same thing
twice changes nothing, so two senders on one repo can't double up. `freehand watch --status` shows what a config
watches and what it has handled; `--once` checks once; `--install` checks every minute in the background.

**Stopping.** Ctrl-C or SIGTERM stops the whole watcher, not just the pause between checks. A check
under way ends its command (and whatever that started), removes its scratch folder of drawn pages,
and saves no state, so the same changes are handled the next time it starts; state files are written
whole or not at all. It exits 130 after Ctrl-C and 143 after SIGTERM (128 plus the signal, as a
shell reports it), and a second Ctrl-C exits at once. A command that runs and fails is a different
thing: it is logged with why (`the command failed: exited 3`) and tried again after five minutes.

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
`cli/watcher.ts`, wired together in one place (`fromConfig` and `fromArgs` in `cli/watch.ts`). Tests and other setups pass their own. There's
no dependency-injection container: Freehand's TypeScript runs by Node stripping its types, which
rules out decorators and constructor parameter properties, and a handful of interfaces wired by hand
doesn't need one. If the pieces grow past that, a container can wire them without changing them.

Sending has the same shape: a **Store** (a Drive folder in the script, a folder on disk in the CLI)
behind the placement rules in `src/place.ts`. A **device profile** (`src/devices/`) holds a tablet's page size, folders and file names, and its reader.
