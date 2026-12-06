---
title: When something doesn't arrive
description: A PDF that isn't on the device, marks that don't show up, notebook pages that aren't read, a watcher that does nothing. What to check, in order.
---

Freehand moves files between three places: your computer, your synced drive and your device. When something doesn't arrive, it has stopped at one of them. Find your case below and check from the top.

## A PDF you sent isn't on the device

1. **Did `freehand send` say it placed it?** A send that worked ends with a line like `placed proofs/My notes - proof 1.pdf`. If it stopped with a message, see [the next section](#freehand-send-stops-with-a-message).
2. **Is the file in your drive's folder on this computer?**

   ```sh
   ls "<your drive>/Supernote/Document/proofs"
   ```

   Proofs go in `proofs`, reading copies in `study`, and web articles in `articles`, unless your `freehand/settings.json` says otherwise.
3. **Is your sync app running?** The sync app carries the file from your computer to the cloud. If Google Drive for desktop is paused or closed, the file waits on your computer.
4. **Has the device synced?** Sync it, then look in the folder again.

In a repo, ask what's due:

```sh
freehand send --plan
```

- **"Nothing is due"** means every reading copy is as it was when last sent, and the proofs queue is empty. To send a proof, add the file under `proofs:` in `paper.yml` and commit.
- **"paper.yml says placed_by: workflow"** means GitHub Actions sends this repo, not your computer. Push, and the workflow sends it.

## `freehand send` stops with a message

| It says | Do this |
|---|---|
| there's no config, or the config has no drive | Run `freehand init`, or name the drive with `--drive <path>` |
| the drive has no settings file | Run `freehand init --drive "<your drive>"`. It writes `freehand/settings.json`, which says where the device's folders are |
| Chromium isn't installed | Run the command it prints. Freehand prints PDFs with Chromium, and it's installed once |
| the site showed a bot check, or the page looks cut short | Save the page from your own browser (in Chrome: Save Page As, Webpage, HTML Only) and send it with `--html <that file>`. Freehand never works around a sign-in or a paywall |
| the file isn't markdown | `send` takes a markdown file or a web address. Put a PDF you already have into the device's folder yourself |

## Your marks don't show in `freehand marks scan`

1. **Sync the device after marking.** A Supernote keeps your ink in a file beside the PDF, `<name>.pdf.mark`. Until that file syncs back, there's nothing to read:

   ```sh
   ls "<your drive>/Supernote/Document/proofs"
   ```

2. **Is it a PDF Freehand sent?** With nothing named, `scan` lists only the PDFs Freehand has a record of. Name a folder to list every marked PDF in it:

   ```sh
   freehand marks scan "<your drive>/Supernote/Document"
   ```

3. **Was it renamed on the device?** A proof's record is found by where the PDF was placed, and by its name. A renamed PDF is listed when you name its folder, but without its round, and it can't be applied. Give it its name back.

A proof that is listed, but isn't `ready to apply`:

- **`not done`** means the Done page has no ink. Tick the box on the last page and sync.
- **`applied <date>`** means the round is closed. Send the next one.

## New notebook pages aren't read

1. **Has the notebook synced?** Look for its `.note` file in `<your drive>/Supernote/Note`.
2. **Is its folder in your config?** With nothing named, `freehand pages scan` reads the folders under `notebooks:` in `~/.freehand/config.yml`. Name a notebook or a folder to scan it anyway.
3. **Has the page been read already?** A page is drawn again only when its ink changes. `freehand pages status` shows each notebook's counts.
4. **Is it a conflict copy?** A file with `_CONFLICT_` in its name is a second copy, made when two versions of a notebook met in a sync. Freehand skips it. Open both on the device and keep one.

## The watcher does nothing

```sh
freehand watch --status        # what it watches, and what it has handled
tail ~/.freehand/watch.log     # for the launch agent
```

- **It waits for quiet.** Nothing is read until the folder has been quiet for three minutes, so a sync that's still uploading isn't read half done.
- **It starts from now.** What synced before the watcher first ran isn't replayed. Scan it by hand once.
- **Marks aren't watched until you say so.** `freehand init` writes `notebooks:` and no `marks:`. Add the folders you mark PDFs in, for example `marks: [Supernote/Document/proofs]`.
- **Your `then:` command failed.** The same changes are tried again after five minutes, and the reason is in the log. The launch agent keeps the `PATH` it was installed with, so after installing a new tool, run `freehand watch --install` again.
- **A repo isn't sent.** The watcher sends a repo when its checked-out commit moves on, and only a repo whose `paper.yml` says `placed_by: local`.

## A file Freehand can't read

```sh
freehand supernote inspect "<the file>.note"
```

It prints how the file is stored: its version, the device it came from, and each page's layers. It holds nothing a page says, so it's safe to paste into an issue.

## Still stuck

[Open an issue](https://github.com/savdevarney/freehand/issues/new/choose) with what `freehand --version` prints, the command you ran, and what it said.
