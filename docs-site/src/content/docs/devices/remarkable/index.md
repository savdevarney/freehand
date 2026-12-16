---
title: reMarkable (early preview)
description: Send PDFs to a reMarkable, and read its notebooks and marks back, with the desktop app and either reMarkable's cloud or a USB cable.
sidebar:
  order: 1
  label: reMarkable (early preview)
---

:::caution[Early preview]
reMarkable support is an early preview. Try it in this order, and say what happened in [an issue](https://github.com/savdevarney/freehand/issues):

1. `freehand remarkable status`. It changes nothing, and says what Freehand can reach.
2. Send **one** PDF: `freehand send <file.md>`. See that it arrives, before anything else.
3. Only then read something back.
:::

A reMarkable doesn't sync a folder of yours, so it works differently from a Supernote. A PDF goes **to your reMarkable itself**, and ink comes back through **reMarkable's desktop app**, which keeps a copy of your reMarkable's files on your computer. Freehand reads that copy and never writes to it.

## Before you start

- [Freehand installed](/docs/tutorials/first-proof/), with the first steps of that tutorial done.
- reMarkable's **desktop app** on your computer, signed in, and given time to sync. Your notebooks and the PDFs you've marked come back through it.
- One way to send, either:
  - **The cloud.** Pair this computer with your reMarkable account once, with a one-time code. It's a private service that reMarkable hasn't published, and it may need a Connect plan. It sends into any folder, and can replace a reading copy without losing your marks.
  - **The cable.** Plug your reMarkable in, unlock it, and switch on **Settings, Storage, USB web interface**. It needs no account, but your reMarkable's web page can only add a PDF at the top level: no folders, and no replacing one that is there.

## 1. Set it up

```sh
freehand init --device remarkable
```

It finds the desktop app's folder, writes the config that reads from it, and writes a `settings.json` that names your reMarkable. It sends no test page, because nothing is paired yet. If the app's folder isn't where it looks, name it with `--desktop <folder>`.

Freehand keeps its own records of what it sent in `~/.freehand/remarkable`, since a reMarkable has no synced drive.

## 2. Choose how to send

**The cloud:**

```sh
freehand remarkable pair
```

It says where to get the code: https://my.remarkable.com/device/desktop/connect. Type it at the prompt, or give it with `--code`. Freehand keeps the token it gets back in `~/.freehand/remarkable.json`, readable by you alone, and never prints it. The token is a password for your whole reMarkable account, so don't paste it anywhere.

**The cable:** nothing to do but plug in and switch the USB web interface on.

Which one Freehand uses: what `settings.json` says, in `"remarkable": { "send": "cloud" }` or `{ "send": "usb" }`; without it, the cloud once you've paired, else the cable. `freehand remarkable status` tells you which.

## 3. Check what it can reach

```sh
freehand remarkable status
```

It says whether this computer is paired, whether the desktop app's folder is found, whether your reMarkable answers over the cable, and which way a send will go. Nothing is written or sent.

## 4. Send one PDF

```sh
freehand send ~/notes/plan.md
```

On your reMarkable, a proof is a new document in `Freehand/proofs` (the cloud) or at the top level (the cable), shown without `.pdf`. A reading copy goes to `Freehand/study`. If your reMarkable can't be reached, or the cloud isn't paired, you get a sentence saying what to do, and nothing is recorded as sent.

## 5. Read it back

Mark the proof on your reMarkable, then let the desktop app sync. Freehand reads the app's folder:

```sh
freehand marks scan --out ~/marks-scratch
freehand pages scan --out ~/pages-scratch
```

`marks scan` draws each marked page over the PDF your reMarkable holds, by the name it shows. `pages scan` records your notebooks' pages, with their folders in their names. Both read from the folder `freehand init` wrote into your config as `marks:` and `notebooks:`. Applying a proof's marks and turning pages into notes then work as they do for any device: see [apply a proof](/docs/how-to/apply-a-proof/) and [read notebooks](/docs/devices/supernote/read-supernote-notebooks/).

## Good to know

- **Ink that isn't read.** Pages in a format older than reMarkable's version 6 (software before 3.0) are listed but not drawn, with a line that says so. Opening the notebook on your reMarkable or the desktop app once updates them. Typed text isn't drawn; pen and highlighter are, in grey and tints.
- **A page you added between a PDF's pages** has no PDF page under it, so it is left out of a PDF's marks, with a line saying so.
- **A reMarkable 2 or a Paper Pro.** Both are 3:4, the same shape as Freehand's page, so a proof fits as it is. The Paper Pro Move's paper size isn't confirmed.
- **Watching.** `freehand watch` can be pointed at the desktop app's folder, but that hasn't been tried either.
- **Moving or renaming a PDF** on your reMarkable starts its page state again, since a PDF is remembered by its folder and name. A notebook keeps its history through either.
- **The cable and a repeat.** A reading copy sent twice over the cable stops with a sentence: your reMarkable's web page can't replace a document. Use the cloud for that.
