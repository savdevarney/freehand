---
title: An article on paper, there and back
description: Send a web page to your e-ink device as a reading copy, underline and write in the margin, and bring what you marked back as notes. About 15 minutes.
sidebar:
  order: 2
---

In this tutorial you will send a web article to your device, read it with a pen in your hand, and bring your underlines and margin notes back as notes. It's the reading half of Freehand. Nothing is edited, and there's nothing of your own to prepare.

It builds on [Your first proof](/docs/tutorials/first-proof/). Do that one first: it installs the `freehand` command and writes your config.

## 1. Pick an article

Use a short page from these docs: [Why paper](/docs/explanation/why-paper/). Its address is `https://freehand.sh/docs/explanation/why-paper/`.

## 2. Send it

```sh
freehand send https://freehand.sh/docs/explanation/why-paper/
```

```text
placed articles/Why paper.pdf
Sent "Why paper" as a reading copy (4 pages). It's on the device after its next sync. 566 words, 0 images.
```

`send` loaded the page with an ad blocker, kept the article and left the menus behind, and made a PDF with even margins and larger type, for reading straight through. It saved the PDF in an `articles` folder beside your proofs.

It's a **reading copy**, not a proof. The page isn't yours to edit, so there's no Done page and no rounds. The **record** in your drive's `freehand/sent` folder says which address the words came from and the day you clipped them.

## 3. Read it with a pen

Sync your Supernote. Open `Document`, then `articles`, then **Why paper**.

Read it. On the first page, underline a sentence you'd want to find again. On the second, write a thought in the margin: a question, or a few words of your own. Then sync again.

## 4. See what came back

```sh
freehand marks scan
```

```text
Why paper.pdf: 2 pages marked | last marked 2026-12-06 | copy
```

`scan` found the article, with ink on two of its pages. The line ends `copy`, so Freehand knows these marks are notes, not edits.

## 5. Turn the marks into notes

Pick one of these. They end in the same place.

### By hand

Draw the marked pages:

```sh
freehand marks scan --out ~/article-marks
```

Open the pictures in `~/article-marks`. Each one is a page of the article with your pen on it, in red. Copy the sentence you underlined and your margin note into wherever you keep notes. Then delete the pictures:

```sh
rm -r ~/article-marks
```

The pictures are of your handwriting, so they go as soon as you've read them.

### With your AI

Give your AI agent Freehand's skills, once:

```sh
freehand skills
```

That links them into Claude Code's skills folder. For another agent, add `--to <its skills folder>`. Then ask it:

> Read my marks on Why paper.

It reads each marked page as a picture and gives you the sentence you underlined, quoted only as far as you marked it, and your margin note in your own words. If it knows where you keep notes, it puts them there. Otherwise they're in its reply.

## 6. Keep reading

A reading copy is never finished. Go back to the article on your device, mark a third page, and sync. Run `freehand marks scan` again:

```text
Why paper.pdf: 3 pages marked | last marked 2026-12-06 | copy
```

Your earlier marks are still there. The copy stays on your device for as long as you want to read it.

## What you've done

You sent a web page to paper, read it by hand, and brought what you marked back as notes. The page was never changed, and your handwriting was only ever drawn into a folder you deleted.

## Where to go next

- **Send something of your own to read.** `freehand send notes.md --copy` makes a reading copy of a markdown file. [Send a markdown file, a web page or a Google Doc](/docs/how-to/send-a-doc-or-file/) has the rest, and what to do when a page sits behind a sign-in.
- **See only what's new since you last looked.** [Turn a reading copy's marks into notes](/docs/how-to/turn-a-copys-marks-into-notes/) shows how.
- **Edit by hand, not only read.** [A Google Doc on paper, there and back](/docs/tutorials/first-doc-loop/) and [A repo on paper, there and back](/docs/tutorials/first-repo-loop/) take a draft of yours round the whole loop.
- **Why there are two kinds.** [Proofs and reading copies](/docs/explanation/proofs-and-reading-copies/).
