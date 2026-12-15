---
title: Supernote
description: How a Supernote works with Freehand, from the Google Drive sync and its folders to the models tried and the guides for it.
sidebar:
  order: 1
---

A Supernote is the device Freehand is built for and used on every day. It syncs through Google Drive, and Freehand works with the files in your drive's `Supernote` folder.

## How it syncs

Your Supernote syncs to Google Drive. [Google Drive for desktop](https://www.google.com/drive/download/) puts those folders on your computer, and Freehand reads and writes them there. Freehand never talks to the device. A PDF reaches it, and ink comes back, each time the device syncs.

## The folders Freehand uses

| Folder in your drive | What's in it |
|---|---|
| `Supernote/Note` | Your notebooks, one `.note` file each. Freehand reads them, and only writes to one when you ask it to [add pages](/docs/devices/supernote/put-an-image-in-a-notebook/), keeping a copy first. |
| `Supernote/Document` | PDFs you read and mark. Freehand puts files here, and reads the marks you make on them. |
| `Supernote/Document/proofs` | Proofs, the PDFs you mark up and send back. |
| `Supernote/Document/study` | Reading copies, to read and annotate without a round to apply. |
| `Supernote/Document/articles` | Web articles, as reading copies. |

A proof is never replaced. The next round is a new file. See [proofs and reading copies](/docs/explanation/proofs-and-reading-copies/).

## What Freehand reads

- **Notebooks** (`.note`). Freehand records each page, draws the new and changed ones, and hands them to your AI. See [read Supernote notebooks](/docs/devices/supernote/read-supernote-notebooks/).
- **Marks** (`.mark`). When you write on a PDF, the device saves your ink in a file beside it, called `<name>.pdf.mark`. Freehand draws that ink over the PDF. See [apply a proof](/docs/how-to/apply-a-proof/).

Files with `_CONFLICT_` in the name are copies the device makes when two versions of a notebook meet. Freehand skips them.

## Models

- **Nomad (A6 X2).** The one Freehand is built and tested on. Notebooks Freehand wrote have opened on it, and Ask Agent was written against it.
- **Manta (A5 X2) and A6 X.** Freehand can make notebooks shaped for them (`--device manta` or `a6x`), but notebooks written for them haven't been tried on a device.

## Things to know

- **Sync before you add pages to a notebook, and sync after.** If the device and your drive both change a notebook between syncs, one of the two can lose. See [put an image in a notebook](/docs/devices/supernote/put-an-image-in-a-notebook/).
- **A sync conflict** can happen when the device holds edits that haven't synced. What to check is in [when something doesn't arrive](/docs/how-to/when-something-doesnt-arrive/#new-notebook-pages-arent-read).
- **Marks only come back after a sync.** Until `<name>.pdf.mark` syncs, there's nothing to read.

## Guides for the Supernote

- [Read Supernote notebooks](/docs/devices/supernote/read-supernote-notebooks/): track your handwritten pages and file what's on them into your notes.
- [Put an image in a notebook](/docs/devices/supernote/put-an-image-in-a-notebook/): make a notebook with your images on its pages, to write on and around.
- [Set up Ask Agent](/docs/devices/supernote/set-up-ask-agent/): install the plugin and ask Claude a question from the page.

To start from the beginning, do [your first proof](/docs/tutorials/first-proof/).
