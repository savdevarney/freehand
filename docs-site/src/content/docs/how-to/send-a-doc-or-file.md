---
title: Send a markdown file, a web page or a Google Doc
description: Get one document onto your e-ink device as a PDF, as a proof to edit or a reading copy to read and annotate.
sidebar:
  order: 2
---

Two choices: where it comes from (a markdown file, a web page or a Google Doc), and what you want on paper, a **proof** or a **reading copy**:

- A **proof** is one round of edits. It ends with a Done page, and every round is a new file. Your marks become edits to the source.
- A **reading copy** is for reading. It keeps one name and is rewritten in place when the source changes, so your marks stay beside it. Your marks become notes, never edits.

Either can go on a different page: larger type, no notes margin, room under each heading, the margin on the left. [Choose a page](/docs/how-to/choose-a-page/) shows how. With nothing said, you get a wide margin for notes on the right.

:::tip[For your AI]
The `freehand-send` skill is this guide written for an agent. `freehand skills` gives it to yours: see [skills](/docs/reference/skills/).
:::

## Send a markdown file

Markdown is rendered on your computer. You need Node 22.18 or later and the Chromium that Freehand prints with. If you installed the command with `npm install -g`, get it once with `cd "$(npm root -g)/@savdevarney/freehand" && npx playwright install chromium`. In a clone, `npx playwright install chromium` does it.

```sh
freehand render notes.md --mode proof --title "My notes" --source "notes.md" --version "v1" \
  --place "<your drive>"
```

`--place` takes the top of your synced drive, the folder Google Drive for desktop keeps on disk. It saves the PDF straight into the device's folder, and the record and snapshot into `freehand/sent/`. For a reading copy, use `--mode copy`; add `--folder <path>` to put it somewhere other than your copies folder.

Send a proof again and it's the next round, a new file. `--round <n>` picks the round yourself. The command's [full options](/docs/reference/commands/#render) are in the reference.

Without a synced drive, leave out `--place` and use `--out <dir>`. You get the PDF, a record (`.json`) and a snapshot (`.md`) in that folder, and put them on the device yourself.

## Send a web page

A web page is markdown with one step in front: clip it, then send the markdown as a reading copy. It's never a proof, because it isn't your page and your marks can't become edits to it.

```sh
freehand clip https://example.com/some-article --out ./clip
```

`clip` loads the page with an ad blocker, pulls out the article, saves its images beside it, and writes `<slug>.md` and `page.png`. Check the markdown against `page.png`, and remove anything the extraction kept that isn't the article (a newsletter box, "Related" links). Then render it as a copy. Any folder works; this one keeps articles together. `--page article` gives it even margins and larger type for reading straight through; leave it out to keep the wide margin for notes:

```sh
freehand render clip/<slug>.md --mode copy --page article --title "<article title>" --source "<publication>: <article title>" \
  --version "clipped 2026-12-04" --source-ref '{"kind":"web","url":"https://example.com/some-article","retrieved":"2026-12-04"}' \
  --place "<your drive>" --folder articles
```

If `clip` reports **`blocked`** (a bot check or an error) or **`looks_truncated`** (a paywall cut it short), Freehand stops there. It never works around either. Save the page from your own signed-in browser (in Chrome, Save Page As, Webpage, HTML Only) and clip that file with `--html <file>`.

## Send a Google Doc

There are two ways, and the marks come back the same from both.

### From your computer

Download the Doc as markdown (in Docs: **File**, **Download**, **Markdown (.md)**), and send that file with the Doc's link:

```sh
freehand render ~/Downloads/"My essay.md" --doc "<the Doc's link>" --place "<your drive>"
```

`--doc` records the Doc as the source, so a proof's edits go back to it. The title is the file's name, and each send of a proof is the next round. For a reading copy, add `--mode copy`. [A Google Doc on paper, there and back](/docs/tutorials/first-doc-loop/) walks through the whole loop this way.

### With the freehand script

The script runs in your Google account, so there's no download and nothing to run: it lays the Doc out with Google's own export, and works with your laptop shut. It's the first [step up to the cloud](/docs/how-to/step-up-to-the-cloud/). Once it's installed, use whichever of these suits you.

**From the panel.** Open the Doc, find Freehand in the side panel and click **Send as a proof**, or **Send as a reading copy** and pick a folder on the device. Each has a **Page** menu, if you want a page other than your usual one.

**With a tag.** In Drive, open the Doc's **Details** and put a line in its description. The script checks every five minutes and writes back what it did, so the line always shows the state:

```text
freehand: proof                                send one round now
freehand: proof 2 sent 2026-11-30              round 2 went out
freehand: copy, folder: study/papers           keep a reading copy current there
freehand: copy, page: article                  on the article page: even margins, larger type
freehand: proof, error: <what went wrong>      skipped until you edit the line
```

**By asking your AI.** Say "send this Doc to my Supernote". It drops a request in the script's inbox and the PDF lands within a minute.

Sync your device. Proofs are in your proofs folder, copies in your copies folder (or the folder you named).

## What you end up with

| You sent | Where it lands on the device | The marks become |
|---|---|---|
| A proof | `proofs/<title> - proof <n>.pdf` | edits to the source, once you tick Done |
| A reading copy | your copies folder, or the folder you named | notes |

Both are laid out on the same page unless you [choose another](/docs/how-to/choose-a-page/).

Next: [apply a proof's marks](/docs/how-to/apply-a-proof/), or [keep a whole repo on paper](/docs/how-to/keep-a-repo-on-paper/).
