---
title: Have your AI set Freehand up
description: Not a terminal person? Paste one sentence to an AI assistant that can run commands on your computer, and do only the parts that need you.
---

Setting Freehand up is a few commands in a terminal. If you'd rather not type them, an AI assistant can. You do the parts that need you: signing in, syncing your device, and writing on the page.

## What you need

- **A Supernote** that syncs to Google Drive.
- **A Mac.** Freehand is used every day on a Mac, and nobody has reported trying it on Windows or Linux.
- **An AI assistant that can run commands on your computer.** This is the one that matters. Freehand is built and used with **Claude Code**: the Code tab of the Claude desktop app, or `claude` in a terminal. Other assistants that can run commands should work the same way, and nobody has reported one yet.

:::note[On a reMarkable]
The reMarkable is an early preview. Tell your AI to run `freehand init --device remarkable`, and to follow the [reMarkable guide](/docs/devices/remarkable/) for pairing or the cable.
:::

A chat assistant that only talks to you, in a browser tab or on your phone, can't do this, even with Google Drive connected. Bringing your marks back means reading files on your computer, and it has no way to.

## Paste this

> Set me up with Freehand. Follow the freehand-setup skill, linked from https://freehand.sh/llms.txt, and start with its "Before anything" checks. I have a Supernote, and I mostly write in Google Docs.

Change the last sentence to fit you: "I write in markdown files", or "I want my repo's docs on paper".

## What it will ask of you

- **Install [Google Drive for desktop](https://www.google.com/drive/download/) and sign in,** if you haven't. That puts your Supernote's folders on your computer, where Freehand reads and writes them.
- **Install Node,** if your computer doesn't have it: the LTS installer from [nodejs.org](https://nodejs.org), a few clicks.
- **Sync your Supernote,** then look in `Document`, `study` for a page called **Freehand test page**. When it's there, the way out to paper works.

It won't sign in for you, type a password, or approve Google's access screen. Those are yours, and it should say what to click and wait.

Freehand makes PDFs with Google Chrome or Microsoft Edge. If you have neither, setup downloads one large thing: a copy of Chromium, about 100 MB.

## Then ask it for what you want

> Send this Doc to my Supernote as a proof: (the Doc's link)

Mark the proof with your pen, tick the **Done** box on its last page, and sync. Then:

> Apply my proof.

It reads your marks from pictures of the pages and makes the clear edits. A comment or a question waits for your answer.

Two things decide how much of that it can do on its own:

- **To fetch the Doc,** it needs a way to read your Google Docs: for Claude, the Google Drive connector. Without one, download the Doc yourself (**File**, **Download**, **Markdown**) and tell it where the file is.
- **To put your edits back in the Doc,** it needs a way to edit your Google Docs: for Claude, the Google Docs connector. Without one, ask it to list the edits, and make them in the Doc yourself.

## Sending with no computer on

Once Freehand works on your computer, there is a step up: a small script in your own Google account that sends a Doc from a panel inside the Doc, with your laptop shut. [Step up to the cloud](/docs/how-to/step-up-to-the-cloud/) says what it takes. Your assistant can do most of it, and the install needs you in a browser for about ten minutes.

Bringing your marks back still happens on your computer, whichever way a proof was sent.

## If it goes wrong

Ask it to read [when something doesn't arrive](/docs/how-to/when-something-doesnt-arrive/) and work down the list. If it gets stuck, [open an issue](https://github.com/savdevarney/freehand/issues) and say what it tried.
