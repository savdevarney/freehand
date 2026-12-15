---
title: Read Supernote notebooks
description: Track your handwritten notebook pages, transcribe them with your AI, and file what's on them into your notes.
sidebar:
  order: 6
---

Your notebooks sync to Google Drive as `.note` files. The `freehand-read` skill reads them a page at a time, keeps track of which pages are new, changed or read, and files what's on them into whatever notes system you use. You can run it from your computer (the quickest way in) or let GitHub read for you whenever you sync.

:::tip[For your AI]
The `freehand-read` skill is this guide written for an agent. `freehand skills` gives it to yours: see [skills](/docs/reference/skills/).
:::

## Before you start

- [Your first notebook pages](/docs/tutorials/first-notebook-pages/), if you haven't done it. This guide assumes you know what a scan does.
- Your AI agent has Freehand's skills: `freehand skills` links them into Claude Code, and `--to <folder>` into another agent.
- A **state folder**. It holds page ids, dates, ink fingerprints and statuses, with nothing about what your pages say, so it's safe to commit. It's `~/.freehand/pages` unless you say otherwise. To keep it in your notes repo, set `on.pages.state` in your [config](/docs/reference/config/), or pass `--state <dir>`.

## From your computer

1. **Scan your notebooks:**

   ```sh
   freehand pages scan --out ~/pages-scratch
   ```

   With nothing named, it reads every notebook in your config's `notebooks:` folders. Name a notebook or a folder to scan only that. Every page is recorded. Each page still waiting is drawn as `<out>/<notebook>/p<page>.png` with a `.json` beside it. For a first scan of an old notebook, add `--since <date>` to set aside older pages.
2. **Ask your AI:** "read my new pages." It follows the skill:
   - **Parse:** it looks at each waiting page, oldest first, and writes down exactly what's on it in your words. An unreadable word is `[?]`, a guess is `[word?]`, a drawing is one line in italics. Then it runs `freehand pages set <notebook> <page> parsed`.
   - **Process:** it files each parsed page the way your notes system works: a thought into a note of its own, a task into your to-do list, something about a person, book or project onto theirs. A question or instruction for the AI gets done or raised with you. What it can't place, it leaves with a question. Then `set … processed`.
3. **Delete the pictures.** They're your handwriting and live only in the scratch folder.

## Have it happen when you sync

**On your computer.** Put a `then:` command in your [watch config](/docs/reference/config/) and `freehand watch` runs it whenever new pages have synced and the folder has gone quiet:

```yaml
drive: ~/Library/CloudStorage/GoogleDrive-<account>/My Drive
notebooks: [Supernote/Note]
on:
  pages:
    state: ~/notes/freehand/pages
    then: claude -p "read my new pages in $FREEHAND_PAGES"
```

[Run it in the background](/docs/how-to/run-the-watcher-in-the-background/) so it keeps going.

**On GitHub, with the laptop shut.** The freehand script's watcher notices a sync and starts a workflow in your notes repo:

1. Copy [`skills/read/supernote.example.yml`](https://github.com/savdevarney/freehand/blob/main/skills/read/supernote.example.yml) into your notes repo as `.github/workflows/supernote.yml`.
2. Set what its comments list: the variable `FREEHAND_NOTEBOOKS_FOLDER_ID` (the Drive ID of your notebooks folder), a **read-only** Google service account the folder is shared with as a Viewer (keyless sign-in is preferred), and, if you want Claude to read the pages, an `ANTHROPIC_API_KEY` secret. Without a key it only records what's waiting.
3. Give the script the watcher's settings: `GITHUB_TOKEN`, `GITHUB_REPO`, `FOLDER_IDS` and a first `setup` run. The steps are in [the script's README](https://github.com/savdevarney/freehand/blob/main/script/README.md), step 7.

The workflow downloads only the notebooks that changed (`freehand fetch`), records each page and, with a key, has Claude follow the skill and commit what it wrote. Page pictures exist only on the runner for the length of the run. What Claude writes is committed in plain text, so keep the notes repo private.

## Good to know

- **Their words are yours.** A transcription is what the page says. Your AI's reading of it goes in its reply, never mixed into your words.
- **Changed means read again.** A page whose ink or keywords change after it was read comes back as `changed`.
- **Keywords you add on the device** are hints about where a page belongs.
- **Headings and links you make on the device** come through: a heading becomes a heading in the transcription, and a link to another page or to the web becomes a link.
- **Rename a notebook freely.** It keeps its pages' history: the device's own id for the notebook says it's the same one. A copy of a notebook starts new.
- **A page that's hard to read over its template:** add `--no-template` to the scan to draw the ink alone.
- **After a device update,** a notebook in a newer file version than Freehand knows is still read, with a line saying so. If Freehand can't read a file, `freehand supernote inspect <file>` prints how it is stored and nothing a page says, ready to paste into [an issue](https://github.com/savdevarney/freehand/issues).
- **Notebooks you don't want read:** list them under `exclude` in the config, or `FREEHAND_EXCLUDE` for the workflow.
- **Encrypting transcriptions:** if you want pages encrypted at rest, encrypt them with a key only you hold, for example with [age](https://age-encryption.org).
