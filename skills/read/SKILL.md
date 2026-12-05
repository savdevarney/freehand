---
name: freehand-read
description: "Read someone's handwritten notebook pages from a Supernote, page by page: find what's new or changed since last time, transcribe each page in their words, then file what's on it (notes, ideas, todos, things for the AI) into whatever notes system they use. Use when someone says 'read my Supernote', 'I synced', 'what have I written this week', 'parse my notes', or when the freehand watcher reports new pages."
---

# freehand-read

Pages come back from paper here. A notebook on the e-ink device syncs to Google Drive as a `.note` file. This skill reads it a page at a time, keeps track of which pages are new, changed or already read, writes down what each page says in the person's own words, and then files it where it belongs.

Two steps, with a status for each, so a long notebook can be read over several sessions: **parse** (transcribe: `unparsed` → `parsed`), then **process** (file it: `parsed` → `processed`). Marks on PDFs (`.mark` files) aren't notebooks: a proof's marks are freehand-apply's, and a reading copy's are read with `../apply/read-marks.ts`.

## What you need

- **Node 22.18+** and Freehand's packages (`npm ci` in a clone, or the `freehand` command installed).
- **The notebooks:** on a Mac with Google Drive for desktop, they're already at `~/Library/CloudStorage/GoogleDrive-<account>/My Drive/Supernote/Note/`. Otherwise, download the changed `.note` files with the Drive connector (`download_file_content`) into a scratch folder. A year's notebook can be hundreds of MB, so download only what changed since the last scan.
- **A state folder** the person keeps, ideally in their notes repo, for example `freehand/pages/`. It's plain JSON (page ids, dates, ink fingerprints, statuses) with nothing about what the pages say, so it's safe to commit.
- **Where notes go:** their notes system (a folder of markdown, Obsidian, a repo, a Google Doc). Ask once and save the answers in `freehand/settings.json`:
  ```json
  "notebooks": { "folder": "Supernote/Note", "folderId": "<id>" },
  "pages": { "state": "<path to the state folder>", "notes": "<where transcriptions and filed notes go>" }
  ```

## 1. Scan

```sh
node skills/read/read-pages.ts --state <state folder> scan <notebook.note>... --out <scratch>/pages > <scratch>/scan.json
```

Every page is recorded. Every page still waiting to be read (new, changed, or left unread last time) is drawn as `<scratch>/pages/<notebook>/p<page>.png`, with a `.json` beside it: the keywords and titles the person added on the e-ink device, and the e-ink device's own handwriting recognition. `scan.json` lists them. `status` shows each notebook's counts and the next pages to read.

**A first scan of an old notebook:** `--since <date>` sets aside pages created before that date (`skipped`), so a reader doesn't start with years of pages. Ask the person which date.

## 2. Parse: transcribe each page

Oldest first. For each waiting page:

1. **Look at the picture.** The recognition is a hint, often wrong on names and anything unusual. If the person keeps a glossary of their names, terms and corrections, read it first.
2. **Write exactly what's on the page,** in their words and order, and nothing more:
   - an unreadable word is `[?]`, and a guess is `[word?]`, never a plausible substitute;
   - a drawing is one line in italics describing it;
   - their marks (circles, stars, arrows, hashtags) are part of the page: read them with `../apply/marks.md`, plus any meanings they've told you.
3. **Save the transcription** where their notes go, as markdown with a small header:
   ```yaml
   ---
   notebook: 2026-11-day
   page: 14
   page_id: P20261114093012...
   created: 2026-11-14
   keywords: [idea]
   ---
   ```
4. **Mark it read:** `read-pages.ts --state <dir> set <notebook> <page> parsed`.

When the person corrects a reading, fix the transcription, and add the correction to their glossary if they keep one.

## 3. Process: file what's on it

For each parsed page, decide what it holds, and file it the way their notes system works:
- **A thought worth keeping** goes into a note or idea of its own, linked to the page it came from.
- **Something to do** goes into their todo list, with the page as its source.
- **Something about a book, a project or a person** goes onto that book's, project's or person's note.
- **A question or instruction for the AI** (a hashtag like `#agent`, or "AI: …") gets done, or raised with them if it needs a yes.
- **What you can't place:** leave it with a question, rather than guessing where it goes.

Keywords they add on the e-ink device are hints about where a page belongs. Then `set <notebook> <page> processed`. A page whose ink or keywords change later comes back as `changed`, and is read again from step 2.

Tell the person what's new, in a few lines grouped by topic: what you filed, and the questions you're leaving them. Patterns across pages and days (an idea that keeps coming back, two that contradict) are worth a line too.

## Rules

- **Their words are theirs.** A transcription is what the page says. Your reading of it (what it means, where it connects) goes in your reply or clearly marked as yours, never mixed into their words.
- **Pictures are temporary.** The page pictures and recognition stay in your scratch folder and are deleted when you're done. Only the state folder is kept.
- **Private stays private.** Handwritten pages hold things people don't say out loud. Keep transcriptions where only they can read them, never quote a page in a public place (a commit message, a pull request, a shared doc) unless they asked, and skip any notebook they've told you not to read. If they want pages encrypted at rest, encrypt the transcriptions with a key only they hold, for example with [age](https://age-encryption.org).
- **Changed means read again.** Never assume a changed page says what it said before.

## Reading automatically

The freehand script's watcher (`../../script/watch.ts`) notices when a sync brings new pages and starts a GitHub workflow in the person's notes repo. `supernote.example.yml`, beside this file, is that workflow: a short file that calls Freehand's shared workflow (`../../.github/workflows/read-notebooks.yml`), so fixes on Freehand's main reach the person without copying anything again. Copy it into the notes repo as `.github/workflows/supernote.yml`. It downloads only the notebooks that changed (`fetch-notebooks.ts`, with a read-only Google service account), records every page, and, given an `ANTHROPIC_API_KEY` secret, has Claude follow this skill on the waiting pages and commit the notes. Its comments list the settings it needs. Without a key it only records what's waiting, and the reading happens in a session. Tested 2026-12-03 in a fresh private repo, as a new user would set it up: keyless sign-in, a year of real notebooks (about 650 MB) downloaded and recorded without a key, then a test notebook transcribed and filed by Claude, in about a minute. That test ran the workflow's first readers, written in Python. Run again 2026-12-05 with the readers rewritten in TypeScript, on that repo's state and as a new user from an empty one: the test notebook downloaded with keyless sign-in and recorded, then transcribed and filed by Claude.

To use a fork, change the file's `uses:` line and add `freehand-repo` under `with:`, as its comments say. If that repo is private, add a `FREEHAND_TOKEN` secret (a fine-grained token that can read its contents) and let the person's repos use its workflows (Settings, Actions, General, Access).
