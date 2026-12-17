---
title: Turn a reading copy's marks into notes
description: Bring back what you underlined and wrote on a reading copy, all of it or only what's new, and what happens to your marks when the copy is sent again.
---

A reading copy is something you read with a pen: an article, a paper, a draft you aren't editing. What you mark on it comes back as notes, never as edits. This is the job of the `freehand-apply` skill, which reads a copy's marks as well as a proof's.

:::tip[For your AI]
The `freehand-apply` skill is this guide written for an agent. `freehand skills` gives it to yours: see [skills](/docs/reference/skills/).
:::

## Before you start

- A reading copy on your device that you've marked, and synced. [An article on paper, there and back](/docs/tutorials/first-article/) makes one.
- To use your AI: it has Freehand's skills (`freehand skills`).

## With your AI

Ask it:

> Read my marks on `<the copy's title>`.

Here's what the skill does:

1. **Finds the copy** with `freehand marks scan`. A copy's line ends `copy`.
2. **Draws each marked page** with `freehand marks`, your ink over the PDF's own page.
3. **Gives you what you marked:** the passages you underlined or highlighted, quoted only as far as you marked them, and your margin notes in your own words, with where each one sits.
4. **Puts them where you keep notes.** If it doesn't know where that is, they're in its reply.

A copy has no Done box, so there's nothing to tick and nothing to close. Ask again whenever you've read more.

## By hand

Draw the marked pages of everything Freehand sent:

```sh
freehand marks scan --out ~/marks-scratch
```

Or of one PDF:

```sh
freehand marks "<your drive>/Supernote/Document/articles/Why paper.pdf" --out ~/marks-scratch
```

Each picture is a page with your pen in red and your highlighter as a yellow tint. Type up what you want to keep, then delete the folder. The pictures are your handwriting.

## Only what's new

A copy you keep reading gathers marks over weeks. Two ways to see only the latest:

```sh
freehand marks scan --since 2026-12-01                             # pages that changed on or after a day
freehand marks scan --state ~/notes/freehand/marks --out ~/marks-scratch   # only pages new or changed since you last drew them
```

`--state` is a folder you keep. It remembers a fingerprint of each marked page's ink, and nothing a mark says. [Review your marks](/docs/how-to/review-your-marks/) has the detail.

## Have it happen when you sync

Name the folder in your [watch config](/docs/reference/config/), with a command to start your AI:

```yaml
marks: [Supernote/Document/articles]
on:
  marks:
    then: claude -p "read my new marks in $FREEHAND_MARKS and add them to my notes"
```

`freehand watch` draws the marked pages into a scratch folder, runs the command with `FREEHAND_MARKS` set to it, and deletes the folder when the command ends.

## When the copy is sent again

A reading copy keeps one name. When its source changes and it's sent again, the PDF is rewritten in place:

- **Your marks stay beside it.** The device ties marks to the file's name, and the name hasn't changed.
- **The copy as you marked it is kept.** Before a marked copy is rewritten, the old PDF and its marks are copied to `freehand/kept/<title>/<time>/` on your drive.
- **Your ink stays where you put it on the page.** After a large change to the words, an underline may no longer sit under the same sentence. The kept copy shows it as you made it.

Every option is in the [commands reference](/docs/reference/commands/#marks).
