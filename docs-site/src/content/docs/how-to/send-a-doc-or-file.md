---
title: Send a markdown file, a web page or a Google Doc
description: Get one document onto your e-ink device as a PDF, as a proof to edit or a reading copy to read and annotate.
sidebar:
  order: 2
---

Two choices: where it comes from (a markdown file, a web page or a Google Doc), and what you want on paper, a **proof** or a **reading copy**:

- A **proof** is one round of edits. It ends with a Done page, and every round is a new file. Your marks become edits to the source.
- A **reading copy** is for reading. It keeps one name and is rewritten in place when the source changes, so your marks stay beside it. Your marks become notes, never edits.

[Proofs and reading copies](/docs/explanation/proofs-and-reading-copies/) says why there are two.

Either can go on a different page: larger type, no notes margin, room under each heading, the margin on the left. [Choose a page](/docs/how-to/choose-a-page/) shows how. With nothing said, you get a wide margin for notes on the right.

:::tip[For your AI]
The `freehand-send` skill is this guide written for an agent. `freehand skills` gives it to yours: see [skills](/docs/reference/skills/).
:::

## Send a markdown file

Markdown is rendered on your computer. You need Node 22.18 or later and the Chromium that Freehand prints with. If you installed the command with `npm install -g`, get it once with `cd "$(npm root -g)/@savdevarney/freehand" && npx playwright install chromium`. In a clone, `npx playwright install chromium` does it.

```sh
freehand send notes.md
```

That's a proof, saved straight into the device's folder, with its record and snapshot in `freehand/sent/`. `send` reads where your drive is from `~/.freehand/config.yml`, which `freehand init` writes; `--drive <path>` names another.

- **The title** is the file's first heading, or its name. `--title "My notes"` says otherwise.
- **A reading copy:** add `--copy`, and `--folder <path>` to put it somewhere other than your copies folder.
- **The next round:** send a proof again and it's a new file, `proof 2`. `--round <n>` picks the round yourself.
- **In a git repo,** a file with nothing uncommitted is recorded by its commit, so its edits can come back as a pull request. Any other file is recorded by its path and the day.

Without a synced drive, use `--out <dir>`. You get the PDF, a record (`.json`) and a snapshot (`.md`) in that folder, and put them on the device yourself.

## Send a web page

```sh
freehand send https://example.com/some-article
```

`send` loads the page with an ad blocker, pulls out the article, saves its images, and sends it as a reading copy in your `articles` folder, on the article page: even margins and larger type for reading straight through. `--folder` and `--page` change either. It's never a proof, because it isn't your page and your marks can't become edits to it.

If the page is **blocked** (a bot check or an error) or **looks cut short** (a paywall), Freehand stops there. It never works around either. Save the page from your own signed-in browser (in Chrome, Save Page As, Webpage, HTML Only) and give that file with `--html <file>`.

**To check the clip before it goes,** do the two steps yourself. `clip` writes the article as `<slug>.md` with `page.png` beside it, the page as a reader saw it:

```sh
freehand clip https://example.com/some-article --out ./clip
```

Check the markdown against `page.png`, and remove anything that isn't the article (a newsletter box, "Related" links). Then render it as a copy:

```sh
freehand render clip/<slug>.md --mode copy --page article --title "<article title>" --source "<publication>: <article title>" \
  --version "clipped 2026-12-04" --source-ref '{"kind":"web","url":"https://example.com/some-article","retrieved":"2026-12-04"}' \
  --place "<your drive>" --folder articles
```

`render` is what `send` runs underneath, with every option yours to set: the source's label, the version in the footer, the record's source. Its [full options](/docs/reference/commands/#render) are in the reference.

## Send a Google Doc

There are two ways, and the marks come back the same from both.

### From your computer

Download the Doc as markdown (in Docs: **File**, **Download**, **Markdown (.md)**), and send that file with the Doc's link:

```sh
freehand send ~/Downloads/"My essay.md" --doc "<the Doc's link>"
```

`--doc` records the Doc as the source, so a proof's edits go back to it. The title is the file's name, and each send of a proof is the next round. For a reading copy, add `--copy`. [A Google Doc on paper, there and back](/docs/tutorials/first-doc-loop/) walks through the whole loop this way.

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
