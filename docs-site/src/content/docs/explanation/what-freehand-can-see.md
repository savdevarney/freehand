---
title: What Freehand can see
description: What Freehand reads, what leaves your computer, where it goes and when. Freehand has no server of its own.
sidebar:
  order: 6
---

Freehand has no server, no account and no analytics. Nothing you send, write or mark goes to Freehand's author. It runs in places that are already yours: your computer, your Google Drive, your AI's account, and, if you add them, your Google account's scripts and your GitHub.

This page says what each part reads, and what leaves your computer when you use it.

## On your computer

| When you | What is read | What leaves your computer |
|---|---|---|
| install the command | nothing of yours | A download from npm. Freehand prints with the Google Chrome or Microsoft Edge on your computer, in an empty profile: it never sees your tabs, sign-ins or cookies. With neither, it downloads Chromium from the Playwright project's download servers. |
| send a markdown file | the file, and the pictures it names | The PDF goes into your drive's folder, and your sync app carries it to your cloud storage. A picture the file links to on the web is fetched from that address. Nothing else is loaded: the page is printed with scripts off. |
| send a web article | the page at that address | Freehand opens the address, like a browser would, and downloads its pictures. It also downloads an ad blocker's filter lists from that blocker's public repository on GitHub, and keeps them in `~/.cache/freehand`. |
| send a page you saved (`--html`) | the saved file | Only its pictures are fetched. Its scripts never run. |
| scan for marks or new pages | the PDFs, `.mark` and `.note` files in the folders you named | Nothing. Pictures of the pages are drawn into a folder on your computer. The state Freehand keeps (`~/.freehand`) says which pages it has seen, and holds nothing a page says. |
| run the watcher | the same folders, once a minute | Nothing by itself. If you gave it a `then:` command, it runs that command. |

Every PDF Freehand sends leaves a **record** in your own drive (the `sent` folder in `freehand/settings.json`): what was sent, when, and a copy of the text as printed, so your marks can be matched to the words later.

## Your AI

Freehand doesn't call an AI. Your AI agent runs Freehand's commands and reads what they draw. When it reads your marks or your notebook pages, **pictures of those pages go to your AI's provider**, under your account with them and their terms: Anthropic, if your agent is Claude. That includes anything written on those pages.

A page you don't want read by an AI shouldn't be in a folder you ask it to read. `notebooks:` and `marks:` in `~/.freehand/config.yml` say which folders those are, and `exclude:` there leaves a notebook out by name.

## The script in your Google account

The [step up to the cloud](/docs/how-to/step-up-to-the-cloud/) installs an Apps Script that runs as you. Google asks you to approve what it may do, and the permissions are wider than what it uses:

| Google's screen says | What the script does with it |
|---|---|
| See, edit, create and delete all of your Google Drive files | Finds Docs with a `freehand:` line, writes PDFs into your device's folders, writes records, and reads your `freehand/settings.json`. Google has no narrower permission that covers "the Docs I tag", so it asks for all of Drive. |
| See, edit, create and delete all your Google Docs documents | Reads a tagged Doc to print it, and shows the Freehand panel. |
| Connect to an external service | Asks Google's own export for a Doc's text. With Send to paper, calls GitHub with the token you gave it, to fetch PDFs and to start a workflow. With `WATCH_URL` set, calls that address. |
| Allow this application to run when you are not present | Checks for work on a timer, once a minute. |

The script is yours: it's in your account, you can read every line of it at script.google.com, and you can remove it and its access at [myaccount.google.com/permissions](https://myaccount.google.com/permissions). Nobody else is given access by installing it.

## GitHub, if you use Send to paper

When a repo is sent by GitHub Actions, the PDFs are made on a GitHub runner and left as **workflow artifacts** for the script to pick up. The script deletes each one once it's placed, usually within a minute, and GitHub deletes any that are left after 14 days. Until then, anyone who can see that repo's Actions runs can download them. For a private repo, that is the people with access to it. For a public repo, that is anyone signed in to GitHub, which is rarely a surprise, since the files they're printed from are public too.

A workflow that reads notebook pages in the cloud sends pictures of those pages to Anthropic with the API key you gave it, the same as an agent on your computer would.

## Ask Agent, on the device

Ask Agent sends Claude only what you ask about: a picture of what you lassoed and the pages around it, or the passage you selected and a picture of its page. It goes straight from the device to Anthropic's API with your own key, or to your own Claude agent if you pointed it at one. [Set up Ask Agent](/docs/devices/supernote/set-up-ask-agent/) has the details.

## Removing it

[Update or remove Freehand](/docs/how-to/update-or-remove-freehand/) lists everything Freehand put on your computer and in your drive, and how to take each one away.
