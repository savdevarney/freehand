---
title: Your first proof
description: Go from nothing to a proof on your e-ink device, and bring your handwritten marks back. About 20 minutes.
sidebar:
  order: 1
---

In this tutorial you will send a short document to your e-ink device as a **proof**, mark it up with your pen, and bring those marks back to your computer. Everything runs on your own computer and your sync app. You don't need an Apps Script, a Google Cloud project or a GitHub token.

When you're done, you will have seen the whole loop once: words go out to paper, and your handwriting comes back.

## Before you start

You need:

- **A Supernote** that syncs to Google Drive. A reMarkable is an early preview: see the note below.
- **A Mac, with [Google Drive for desktop](https://www.google.com/drive/download/)** installed and signed in, so the device's folders appear on this computer. Freehand is used every day on a Mac. On Linux or Windows nobody has reported trying it: there, tell `freehand init` where the drive is with `--drive <path>`.
- **Node 22.18 or later.** Open the Terminal app and run `node --version`. If it says `command not found`, or a number below 22.18, install the LTS version from [nodejs.org](https://nodejs.org).

Sync your Supernote once before you begin, so its `Supernote` folder is in Drive.

:::note[On a reMarkable]
The reMarkable is an early preview, and its first steps differ: run `freehand init --device remarkable`, and send PDFs through reMarkable's cloud or a USB cable. Start with the [reMarkable guide](/docs/devices/remarkable/).
:::

:::tip[Not at home in a terminal?]
An AI assistant that can run commands on your computer can do the typing, and you do the parts that need you: [have your AI set Freehand up](/docs/how-to/have-your-ai-set-it-up/).
:::

## 1. Install the command

```sh
npm install -g @savdevarney/freehand
```

Now run:

```sh
freehand --version
```

It prints `0.10.1`. Run `freehand` on its own and it lists every command it has. You will use three of them today.

## 2. Set it up

```sh
freehand init
```

`init` asks three questions. Press Enter at each:

1. **Which device?** The default is `supernote`, the only one for now.
2. **Which drive?** It finds Google Drive for desktop in `~/Library/CloudStorage` and prints `Your drive: ...`. With more than one Google account, it takes the one your Supernote syncs to, and asks only if that doesn't settle it.
3. **Which repos should send to paper from here?** Leave this blank. A repo is something to try later: [keep a repo on paper](/docs/how-to/keep-a-repo-on-paper/).

The folder it printed is what these docs call **your drive**: the top of your Google Drive, as it appears on this computer.

Then it writes your config to `~/.freehand/config.yml` and makes the folders Freehand needs in your drive. Freehand makes its PDFs with a browser: the Google Chrome or Microsoft Edge you have. With neither, `init` downloads one for its own use, a copy of Chromium, about 100 MB, with a progress bar. Last, it sends a test page. Among its last lines you should see:

```text
placed copies/Freehand test page.pdf
Sent "Freehand test page" as a reading copy (1 page). It's on the device after its next sync.
Sync the device and the test page will be in your reading copies.
```

Sync your Supernote. Open `Document`, then `study`, and you'll find **Freehand test page**. That page is a reading copy, one kind of thing Freehand sends. Now send a proof.

## 3. Write something to proof

Make a file called `hello.md` in the folder your terminal is in (`pwd` prints which), with any plain-text editor:

```markdown
# Hello, paper

This is my first proof. I'll mark anything I want to change,
then bring the marks back.
```

## 4. Send it as a proof

```sh
freehand send hello.md --title "My first proof"
```

`send` turns the markdown into a PDF shaped for a pen, and saves it straight into your device's proofs folder. It knows where your drive is from the config `init` wrote. It prints:

```text
placed proofs/My first proof - proof 1.pdf
Sent "My first proof" as proof 1 (2 pages). It's on the device after its next sync.
```

Without `--title`, the proof is named for the file's first heading: `Hello, paper`.

Two things about that name:

- **The round goes last.** A Supernote's file list cuts long names in the middle, so the part you need to see comes at the end.
- **A proof is never replaced.** The Supernote ties your marks to a file's name, so the next round of this proof will be a new file, `proof 2`.

The PDF has two pages: your words, with a wide margin on the right, and a **Done** page. Every page names its source and version in the footer, so any mark you make can be traced back to the words it was made on.

## 5. Mark it up

Sync your Supernote. Open `Document`, then `proofs`, then **My first proof - proof 1**.

Mark it the way you'd mark any page: strike out a word, circle another and write a replacement in the margin, add a note. There are no special marks to learn.

When you're finished, go to the last page and **tick the Done box**. Nothing on a proof is applied until you do. It's how you say "I'm finished", and you can take as many sittings as you like first.

Sync again.

## 6. Bring your marks back

The Supernote saves your ink in a file beside the PDF, called `My first proof - proof 1.pdf.mark`. Ask Freehand what has come back:

```sh
freehand marks scan
```

```text
My first proof - proof 1.pdf: 2 pages marked | last marked 2026-12-06 | proof 1 | Done page marked: ready to apply
```

`scan` looks through your device's folders for the PDFs Freehand sent that have marks on them. It found your proof, and ink on its Done page. If it says `no marks found`, the sync hasn't finished: wait a moment and run it again.

Now draw the marked pages:

```sh
freehand marks scan --out ~/proof-marks
```

It says where the pictures are, and draws one for each page you marked, in a folder named for the proof:

```text
~/proof-marks/supernote-document-proofs-my-first-proof-proof-1/page-1.png
~/proof-marks/supernote-document-proofs-my-first-proof-proof-1/page-2.png
```

Open `page-1.png`. It's the PDF's own page with your pen on top of it, in red. That's what comes back: your handwriting, on the page you wrote it on. `page-2.png` is the Done page.

## What you've done

You sent a document to paper, marked it by hand, and brought the marks back as pictures. You now know the shape of the whole loop.

The pictures are of your handwriting, so treat them as temporary. When you've looked, delete them:

```sh
rm -r ~/proof-marks
```

## Where to go next

Take something of your own all the way round: out as a proof, back as edits, and out again. Pick the tutorial for where your words live:

- **In Google Docs:** [a Google Doc on paper, there and back](/docs/tutorials/first-doc-loop/).
- **In files, in a git repo:** [a repo on paper, there and back](/docs/tutorials/first-repo-loop/).

Then:

- **Read your handwritten notebooks.** [Your first notebook pages](/docs/tutorials/first-notebook-pages/) is the loop's other half.
- **Understand what you just did.** [The loop](/docs/explanation/the-loop/) explains how the pieces fit.
