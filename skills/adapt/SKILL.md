---
name: freehand-adapt
description: "Change a fork of Freehand to fit someone's own setup: another e-ink device or page size, another notes system, another source of documents, another AI agent, their own marks and folders. Knows where each choice lives in the code, what every part relies on and must not break, and how to test a change on the real device. Use when someone says 'make Freehand work with my reMarkable / Boox / Kindle Scribe', 'change Freehand to…', 'fork Freehand', or 'adapt this for me'."
---

# freehand-adapt

Freehand is built for one person's setup: a Supernote, Google Drive, Google Docs and a markdown notes repo. It's meant to be forked and changed. This skill helps you change a fork without breaking the loop: out to paper, marks back, applied to the source.

**Settings before code.** Many changes need no code: folders, where reading copies go, where notes go and which parts are on are all in `freehand/settings.json` (freehand-setup). Change code only when settings can't do it.

## 1. Fork it

```sh
gh repo fork savdevarney/freehand --clone && cd freehand
git remote -v          # origin is their fork, upstream is the original
npm ci && npm run check
git switch -c adapt/<what-changes>
```

**Stay easy to update.** Put new behaviour in new files (`src/devices/remarkable/`, `skills/convert/notion.md`) and choose between them by a setting, rather than rewriting shared files. A fork that adds files can still `git pull upstream main` without conflicts.

## 2. Find the seam

| To change | Where it lives | Notes |
|---|---|---|
| **The page** (another e-ink device's screen, a new preset, a new option) | "The page" in `src/core.ts`: `SCREEN` is the screen in inches, `PRESETS` the named pages, `PAGE_OPTIONS` and `WORDS` the words that change one, `pageLayout` what they mean. Then `npm run build` so the Apps Script gets it too, and `npm run docs:generate` for the page reference | Both renderers read it, so Docs and markdown stay alike. A person's own page is a setting, never a code change: `page` and `presets` in settings.json. An option both renderers can't honour doesn't belong here |
| **The words on the pages** (the footer, the Done page) | `src/core.ts` | The footer must still name the source, round and version |
| **Which synced files wake the AI** | `wantedFile` in `src/watch.ts` (both watchers use it) | Add the new device's file types. Keep the quiet wait, so a sync still uploading isn't caught half-done |
| **Reading marks on a PDF** from another device | a new reader in `src/devices/<device>/`, beside `src/devices/supernote/` | It gives each marked page's ink as a picture (`Reader.marks` in `src/devices/device.ts`); `skills/apply/read-marks.ts` then prints the same JSON for every device: pages with `picture`, `page_text`, `marked`, `handwriting`. Many e-ink devices can export an annotated PDF, which only needs the picture of each page |
| **Reading notebook pages** from another device | the same reader's `Reader.notebook` | It gives each page's picture, id and a fingerprint of its ink; the page tracker (`src/ink/pages.ts`) keeps the state format and statuses, and the rule that state holds nothing the pages say |
| **Where notes go** (Obsidian, Notion, a Google Doc, a folder) | `pages.notes` in settings, and step 3 of `skills/read/SKILL.md` | Describe how their system files a note, a todo and a link |
| **What their marks mean** (hashtags, colours, a symbol for "idea") | a section of their own in `skills/apply/marks.md` | Add to the table; don't change the general meanings |
| **Another source of documents** (Notion, Word, a CMS) | a new route in `skills/convert/SKILL.md`, ending in markdown or a Doc | Then freehand-send takes it from there |
| **Another AI agent** | `node tools/link-skills.ts --to <its skills folder>` | The skills are plain Agent Skills folders |
| **Another cloud** (not Google Drive) | the freehand script is Apps Script, so this is the largest change | Sending markdown and reading pages work from any synced folder. Docs and the inbox need Google |

## 3. Keep the contract

Every part relies on these, so a change that breaks one breaks the loop:

- **A proof is never replaced.** Each round is a new file named `<title> - proof <n>.pdf`. E-ink devices tie marks to a file's name.
- **Every page names its source, round and version** in the footer, so every mark maps back.
- **The record and the snapshot** (`SentRecord` in `src/core.ts`, and `<record>.md`) are written once and never changed. Marks are read against the snapshot.
- **Nothing is applied until the Done box is ticked.** Applying writes `<record>.applied.json`.
- **The person's words are theirs:** clear edits are applied, and everything else waits for a yes.
- **Private stays private:** pictures of handwriting are temporary, and state holds no content.

## 4. Test it on the real thing

1. **Unit tests for the new part.** Pure logic goes in `src/` with a `*.test.ts` beside it. `npm run check` runs everything and fails if `script/dist/` is stale.
2. **One real round on the device:** send a short proof, mark it with a deletion, an insertion and a margin note, tick Done, sync, and apply it. Look at the result. A change isn't done until a mark made on the device lands in the source.
3. **Write down what you learned** about the device in `docs/connectors.md`, with the date: what syncs, what the file names look like, and what doesn't work.

## 5. Share it back

If the change would help others (a reader for another e-ink device, a notes system, a source), offer it upstream as a pull request: `gh pr create --repo savdevarney/freehand`. Keep it to the new files and a setting to pick them, with the README's table updated and a line in `docs/connectors.md`. Changes that are only about their own taste stay in their fork.
