---
title: Your first notebook pages
description: Write on a Supernote notebook, sync, and have Freehand record and draw the new pages for your AI. About 15 minutes.
sidebar:
  order: 5
---

In this tutorial you will write a page in a Supernote notebook, and then scan it: Freehand records the page and draws it, ready for your AI to read. By the end you'll have seen how Freehand keeps track of which pages are new, which have changed and which are read.

It builds on [Your first proof](/docs/tutorials/first-proof/). Do that one first: it installs the `freehand` command and writes your config.

:::note[On a reMarkable]
Notebooks are read from reMarkable's desktop app instead of a drive folder. The scan is the same command, and Freehand never writes to the app's folder. See the [reMarkable guide](/docs/devices/remarkable/).
:::

## 1. Write a page

On your Supernote, open or start a notebook and write a few lines on a page. Anything will do: a thought, a to-do, a question for your AI. Sync the tablet and wait for Google Drive for desktop to catch up.

Your notebooks sync to the `Supernote/Note` folder in your drive, one `.note` file for each. List them:

```sh
ls "<your drive>/Supernote/Note"
```

Pick the notebook you wrote in. In the rest of this tutorial it's `Ideas.note`: use your own file's name.

## 2. Scan it

```sh
freehand pages scan "<your drive>/Supernote/Note/Ideas.note" --out ~/pages-scratch
```

The scan does three things:

1. **It records every page** in the notebook, in your **state folder**, `~/.freehand/pages`. That folder holds one small JSON file for each notebook: page ids, dates, a fingerprint of the ink and a status. It holds nothing about what your pages say.
2. **It draws each page that's waiting to be read**, new or changed, as a picture in `~/pages-scratch`. Look inside: you'll find a folder for your notebook with `p0001.png` and a `p0001.json` beside it. The JSON has what the device knows about the page: the keywords you added, the headings you marked (each with a small picture of its own), the links you made, and the Supernote's own handwriting recognition, which is only a hint.
3. **It prints a line of counts** for the notebook, for example `ideas: 14 pages | new 14 | changed 0 | unchanged 0 | blank 0 | skipped 0`, and where the pictures are. When a program runs the scan (your AI, or a script), it gets the same thing in full as JSON: every notebook and its waiting pages.

Open `p0001.png`. It's your page, drawn from the notebook file.

:::note
A first scan of an old notebook can hold years of pages. Add `--since 2026-11-01` to set aside the pages created before a date, so you start with the recent ones.
:::

## 3. See what's left to read

```sh
freehand pages status
```

```text
ideas: unparsed 14 | next: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
```

Every page has a status. The ones you care about start as **unparsed**: nobody has read them yet. Your AI works through the waiting pages, oldest first, in two steps:

- **parsed:** someone has written down what the page says.
- **processed:** what's on the page has been filed where it belongs, in your notes or your to-do list.

## 4. Read a page, and say so

Read `p0001.png` yourself, as your AI would, and then tell Freehand you have:

```sh
freehand pages set ideas 1 parsed
```

The notebook name is the one in the scan's output. `status` now shows one page fewer waiting. Write something new on that page on your Supernote, sync, and scan again: the page comes back as **changed**, because its ink is different. Freehand never assumes a changed page says what it said before.

## 5. Clean up

The pictures are of your handwriting, so they live only as long as you need them:

```sh
rm -r ~/pages-scratch
```

The state folder stays. It has nothing private in it.

## What you've done

You've seen how Freehand follows a notebook page by page, and how it keeps your handwriting out of its records. Scanning by hand every time would be tedious, though. The next step is to let a watcher do it whenever you sync: [run the watcher in the background](/docs/how-to/run-the-watcher-in-the-background/). To have your AI read and file the pages, see [read Supernote notebooks](/docs/devices/supernote/read-supernote-notebooks/).
