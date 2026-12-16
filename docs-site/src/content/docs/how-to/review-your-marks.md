---
title: Review your marks
description: See every marked PDF at once, what changed since a day or since you last looked, and which version each mark was made on.
sidebar:
  order: 6
---

`freehand marks scan` looks through your tablet's folders for marked PDFs and tells you what's there. It runs on your computer, from the folders your sync app keeps on disk. It only draws a page when you ask it to.

:::tip[For your AI]
The `freehand-apply` skill is this guide written for an agent. `freehand skills` gives it to yours: see [skills](/docs/reference/skills/).
:::

## See everything that's marked

```sh
freehand marks scan
```

```text
Plan - proof 2.pdf: 3 pages marked | last marked 2026-12-05 | proof 2 | Done page marked: ready to apply
Plan - proof 1.pdf: 2 pages marked | last marked 2026-12-01 | proof 1 | applied 2026-12-02
Notes.pdf: 1 page marked | last marked 2026-11-28 | copy
```

With no folder named, it uses your [watch config](/docs/reference/config/): the folders under `marks:`, or else the tablet's documents folder, for the PDFs Freehand sent. To see every marked PDF in a folder, Freehand's or not, name it:

```sh
freehand marks scan "<your drive>/Supernote/Document"
```

The lines go to the terminal. The same list is printed as JSON, with more in it: each marked page, when the marks last changed, and for a PDF Freehand sent, its title, round, version and source.

A proof is **ready** when its Done page has ink on it and the round isn't applied yet. Look at the page's picture before you trust it: `scan` knows there is ink, not that the box is ticked.

## Only what changed since a day

```sh
freehand marks scan --since 2026-12-01
```

It lists the pages that changed on or after that day, and leaves out the PDFs that have none.

A Supernote keeps one time for a PDF's marks, not one for each page. So without anything remembered, every page of a PDF has the time its marks file last changed. To tell pages apart, give `scan` somewhere to remember.

## Remember what you've seen

```sh
freehand marks scan --state ~/notes/freehand/marks --out ~/marks-scratch
```

`--state` is a folder you keep, ideally in your notes repo. It holds one small file for each marked PDF: a fingerprint of each marked page's ink, and a time. It holds nothing a mark says, so it's safe to commit.

With it, every page is `new`, `changed` or `unchanged` since it was last drawn for you:

```text
Plan - proof 2.pdf: 3 pages marked | last marked 2026-12-05 | new 1 | changed 1 | unchanged 1 | proof 2 | not done
```

`--out` draws the new and changed pages, and those pages are then remembered as seen. A scan without `--out` only lists, so you can look as often as you like without anything counting as read.

Once pages are remembered, `--since` goes by page: each one keeps the time its ink was first seen.

## Compare with an earlier commit

If the state folder is in a git repo, any commit of it is a point you can compare with:

```sh
freehand marks scan --state ~/notes/freehand/marks --against 4f2a91c
```

Every page is `new`, `changed` or `unchanged` against what was remembered at that commit. A tag or a branch name works too. Add `--out` to draw what changed. Comparing never changes the state.

## Which version a mark was made on

Every proof and copy Freehand sends has a record, and `scan` puts it in the JSON: `version`, and the `source` with the commit of a file in git or the revision of a Google Doc. To list the marked PDFs made from one commit, with [jq](https://jqlang.org):

```sh
freehand marks scan 2>/dev/null | jq '.[] | select(.source.commit // "" | startswith("4f2a91c")) | .pdf'
```

The words as they were printed are beside the record, in `freehand/sent/<record>.md`. Marks are always matched to those, never to the source as it is now.

## Draw the pages

Add `--out <folder>` to any of the above. Each PDF gets a folder of its own, with one picture for each page: the PDF's page with your pen in red and your highlighter as a yellow tint. The JSON gains each page's text, the words you underlined or highlighted, and the Supernote's handwriting recognition, which is only a hint.

The pictures are of your handwriting. Keep them in a scratch folder and delete them when you've read them.

For one PDF, `freehand marks <file.pdf> --out <folder>` does the same, and needs no config.

## Close a round yourself

When you've made a proof's edits by hand, close its round so it stops showing as ready:

```sh
freehand marks close "<your drive>/Supernote/Document/proofs/Plan - proof 2.pdf" --edits 5 --waiting "Risks: is three too many?"
```

It writes `<record>.applied.json` beside the proof's record, the same file your AI writes when it [applies a proof](/docs/how-to/apply-a-proof/). The proof and its marks stay where they are.

## Good to know

- **A PDF Freehand didn't send** is listed when you name its folder, with its pages and times and nothing else. It has no record, so no round and no version.
- **A marks file that can't be read** is listed with the reason in `problem`, and the rest carry on.
- **With the cloud set up, nothing changes.** `scan` reads the same folders and the same records, whoever placed the PDFs.

Every option is in the [commands reference](/docs/reference/commands/#marks).
