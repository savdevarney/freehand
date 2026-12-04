# Start local: `freehand watch` running the whole loop

A proposal. Status: agreed (2026-12-04). Steps 1 to 3 and `freehand watch --status` are built;
`freehand init`, `freehand render --place` and the README's install path are next.

## The idea

Today the first install is the hardest part: Drive folders, a settings file of folder IDs, an Apps
Script, a GitHub token, a workflow. All of that is there so the loop runs with every computer off.
Most people don't need that on day one.

So start local. Install the `freehand` command, put a `paper.yml` in a repo, point Freehand at the
device's folders as your sync app keeps them on disk, and run `freehand watch`. That one process
runs both directions:

- **Send:** a commit to a repo you list, or a file you name, becomes a PDF saved straight into the
  device's folder. The sync app takes it to the device.
- **Read back:** new notebook pages and marks that sync down are drawn and handed to your AI.

No Apps Script, no GitHub Actions, no tokens. When you want the loop to keep running with the laptop
shut, add the hosted pieces (the freehand script, Send to paper in CI). The repo's `paper.yml`
doesn't change, and the two hand off to each other instead of doing the work twice.

```
            ┌─────────────────────────── freehand watch (your computer) ───────────────────────────┐
 your repos │  a new commit ──▶ freehand paper --place ──▶ PDF into the device's folder on disk   │
            │                                                          │ sync app                  │
            │                                                          ▼                           │
            │                                                     e-ink device                     │
            │                                                          │ sync app                  │
            │  notebooks, marks on disk ──▶ freehand pages / marks ──▶ then: your AI (optional)    │
            └──────────────────────────────────────────────────────────────────────────────────────┘
```

## What `freehand watch` watches

One config file instead of a long command line: `~/.freehand/config.yml`, or `--config <file>`.
Paths, not Drive IDs: Drive IDs are only for the Apps Script.

```yaml
device: supernote

# The device's folders, as your sync app keeps them on disk.
folders:
  documents: ~/Google Drive/My Drive/Supernote/Document   # copies go under here
  proofs: ~/Google Drive/My Drive/Supernote/Document/proofs
  notebooks: ~/Google Drive/My Drive/Supernote/Note
  sent: ~/.freehand/sent                                  # the records of what was sent
  inbox: ~/Google Drive/My Drive/freehand/inbox           # optional: the handoff with the freehand script

# Send: these repos' paper.yml, on every new commit to their branch.
repos:
  - ~/notes
  - ~/Code/my-project

# Read back: what happens when pages or marks sync down.
on:
  pages:
    state: ~/notes/freehand/pages        # freehand pages keeps its page records here
    then: claude -p "Read my new Supernote pages with the freehand-read skill"
  marks:
    then: claude -p "Apply the marks in $FREEHAND_MARKS with the freehand-apply skill"

quiet_minutes: 3
exclude: [private.note]
```

### Three kinds of change, each with a built-in step and an optional `then:`

| Change | Noticed by | Built-in step | `then:` gets |
|---|---|---|---|
| **A repo moved on** | its branch's commit changed since the last check (`git rev-parse`, every 30 seconds) | `freehand paper --place`: what's due goes straight into the device's folders, the record is written, and the proof queue is shortened (left uncommitted, or committed if `commit: true`) | `FREEHAND_REPO`, `FREEHAND_SENT` (the PDFs) |
| **Notebook pages** | `.note` files changed, then quiet | `freehand pages scan`: records every page and draws the waiting ones into a scratch folder | `FREEHAND_PAGES` (the scratch folder), `FREEHAND_CHANGED` |
| **Marks** | `.mark` files changed, then quiet | `freehand marks` on each marked PDF, into a scratch folder | `FREEHAND_MARKS` (the scratch folder), `FREEHAND_CHANGED` |

The built-in steps make the loop work with no AI at all: pages are recorded and drawn, and you read
them with the skills whenever you like. `then:` is any command, so the AI step isn't tied to one
agent. Claude Code's `claude -p` is one choice. Others:

- a desktop notification ("3 new pages");
- a script that files them into Obsidian;
- your own pipeline.

The scratch folder is deleted after `then:` finishes, because drawn pages are your handwriting.

`--run` stays as it is today: one command for any change, for people who want to wire things
themselves.

## Sending without CI: `placed_by`

A repo's `paper.yml` already has `placed_by`, which says which machine places its PDFs (the
workflow, or another one). Starting local means `placed_by: local`.

- `freehand watch` sends that repo.
- Send to paper in CI only lists what it would send. It doesn't send anything twice.
- To move a repo to CI later, change one line.

This needs one piece that isn't built: **placing from the CLI**.

- **The rules move:** where each file goes, what it's named, a proof's next round, and not
  overwriting a copy you've already marked on. Today that code lives in `script/paper.ts`, which is
  Apps Script only. It moves to `src/`, which both use.
- **Two places to store files:** a Drive folder (the script) and a folder on disk (the CLI). Each
  sits behind the same small interface.

## Running it

- **In a terminal:** `freehand watch`.
- **macOS, in the background:** `freehand watch --install` adds a launch agent that runs one check
  a minute. Built.
- **Linux:** a systemd user unit, or cron with `--once`.
- **Windows:** later.
- **Doctor:** `freehand watch --status` shows what it watches, the last change it handled, the last
  failure, and whether the freehand script has handed off to it.

## Getting started: `freehand init`

It asks three questions and writes the config:

1. Which device?
2. Where are its folders? It finds Google Drive for desktop's folder (`~/Library/CloudStorage/GoogleDrive-*`)
   and the device's folders inside it, or takes a path for any other sync app.
3. Which repos?

Then it checks the config, sends a test page, and tells you to sync.

The aim: **from install to a PDF on the device in ten minutes, without opening Google Cloud,
Apps Script or GitHub settings.**

## Build order (each its own PR)

1. **The config file and event kinds.** `freehand watch` reads `config.yml` and runs pages and marks
   as separate steps with `then:`. Built (`cli/config.ts`, `cli/steps.ts`).
2. **Placing from the CLI.** The placement rules move into `src/`, and Drive and disk each get a
   store behind one interface. Then `freehand paper --place`, `placed_by: local`, and
   `freehand render --place`. Built, except `render --place` (`src/place.ts`, `cli/place.ts`).
3. **Sending from watch.** Repos in the config are sent on every commit. Built.
4. **`freehand init`** and **`freehand watch --status`**. `--status` is built.
5. **The docs.** "Start local in ten minutes" becomes the README's first install path. The hosted
   pieces become "keep it running with the laptop off".

## Open questions

- **Should watch commit the send record?** With `commit: true` it would commit `freehand/paper.json`
  and the shorter proof queue, as CI does. For now it leaves them for you to commit.
- **Repos on other branches.** Decided: the current checkout. Watch sends whenever `HEAD` moves.
- **One config or several?** One config per person seems right, with each repo keeping its own `paper.yml`.
- **Windows.** Is it worth supporting before someone asks?
