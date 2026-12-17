---
name: freehand-adapt
description: "Change a fork of Freehand to fit someone's own setup: another e-ink device or page size, another notes system, another source of documents, another AI agent, their own marks and folders. Knows where each choice lives in the code, what every part relies on and must not break, and how to test a change on the real device. Use when someone says 'make Freehand work with my reMarkable / Boox / Kindle Scribe', 'change Freehand to…', 'fork Freehand', or 'adapt this for me'."
---

# freehand-adapt

Freehand is built for one person's setup: a Supernote, Google Drive, Google Docs and a markdown notes repo. It's meant to be forked and changed. This skill helps you change a fork without breaking the loop: out to paper, marks back, applied to the source.

**Settings before code.** Many changes need no code: folders, where reading copies go, where notes go and which parts are on are all in `freehand/settings.json` (freehand-setup). Change code only when settings can't do it.

## How Freehand is built

Keep to these when you change it. They are why it stays small enough for one person to hold.

- **Local first.** The whole loop runs on the person's own computer with the `freehand` command: no Apps Script, Google Cloud or GitHub token. The cloud is a step up, never a requirement. A new piece works locally before it works anywhere else.
- **One loop, six seams.** Everything that differs between two people's setups sits at a seam: a device, a way in, a page, a place, a trigger, a way back. Add a piece at one seam and leave the loop in the middle alone.
- **A command says what it does itself.** A command's notes are the comment its script opens with. `freehand <command> --help` and the commands reference print those notes, so an option is documented there or nowhere.
- **The skills are the guides, written for an agent.** Every job has a how-to guide for a person and a skill for an agent, and both run the same `freehand` commands. Change a command, its guide and its skill together. `tools/lockstep.test.ts` fails when a skill or a doc names a command or an option that doesn't exist.
- **Plain lines for a person, JSON for a program.** At a terminal a command prints a few lines. Piped, or with `--json`, it prints JSON.
- **Plain words.** Short sentences, active voice, and the words a person using it would use.

## 1. Fork it

```sh
gh repo fork savdevarney/freehand --clone && cd freehand
git remote -v          # origin is their fork, upstream is the original
npm ci && npm run check
git switch -c adapt/<what-changes>
```

**Stay easy to update.** Put new behaviour in new files (`src/devices/remarkable/`, `skills/convert/notion.md`) and choose between them by a setting, rather than rewriting shared files. A fork that adds files can still `git pull upstream main` without conflicts.

## 2. Find the seam

The seams are the six in `docs/extending.md` (and [the six seams](https://freehand.sh/docs/explanation/the-six-seams/)).

| Seam | To change | Where it lives | Notes |
|---|---|---|---|
| **A device** | Reading marks on a PDF from another device | a new reader in `src/devices/<device>/`, beside `src/devices/supernote/` | It gives each marked page's ink as a picture (`Reader.marks` in `src/devices/device.ts`); `freehand marks` then prints the same JSON for every device: pages with `picture`, `page_text`, `marked`, `handwriting`. Many e-ink devices can export an annotated PDF, which only needs the picture of each page |
| **A device** | Reading notebook pages from another device | the same reader's `Reader.notebook` | It gives each page's picture, id and a fingerprint of its ink; the page tracker (`src/ink/pages.ts`) keeps the state format and statuses, and the rule that state holds nothing the pages say |
| **A device** | Which synced files mean new ink, and the device's folders | `wantedFile` in `src/watch.ts` (both watchers use it); `DEVICES` in `cli/init.ts` | Add the new device's file types. Keep the quiet wait, so a sync still uploading isn't caught half-done |
| **A way in** | Another source of documents (Notion, Word, a CMS) | a new route in `skills/convert/SKILL.md`, ending in markdown or a Doc | Then `freehand send` takes it from there, with rounds, records and snapshots for free |
| **A page** | The page (another device's screen, a new preset, a new option) | "The page" in `src/core.ts`: `SCREEN` is the screen in inches, `PRESETS` the named pages, `PAGE_OPTIONS` and `WORDS` the words that change one, `pageLayout` what they mean. Then `npm run build` so the Apps Script gets it too, and `npm run docs:generate` for the page reference | Both renderers read it, so Docs and markdown stay alike. A person's own page is a setting, never a code change: `page` and `presets` in settings.json. An option both renderers can't honour doesn't belong here |
| **A page** | The words on the pages (the footer, the Done page) | `src/core.ts` | The footer must still name the source, round and version |
| **A place** | Another sync app or cloud (not Google Drive) | `Store` in `src/place.ts`; the disk one is `cli/place.ts` | A sync app that keeps the device's folders on the computer already works: `freehand init --drive <path>`. The freehand script is Apps Script, so Docs and the inbox need Google |
| **A trigger** | Another way to notice new pages or marks | `Source` and `Action` in `cli/watcher.ts` | A new trigger is a new `Source` or a new `Action`; `freehand watch` stays as it is |
| **A way back** | Where notes go (Obsidian, Notion, a Google Doc, a folder) | `pages.notes` in settings, and step 3 of `skills/read/SKILL.md` | Describe how their system files a note, a todo and a link |
| **A way back** | What their marks mean (hashtags, colours, a symbol for "idea") | a section of their own in `skills/apply/marks.md` | Add to the table; don't change the general meanings |
| **A way back** | Another AI agent | `freehand skills --to <its skills folder>` | The skills are plain Agent Skills folders. An agent with no skills folder reads them from `https://freehand.sh/llms.txt` |

## 3. Keep the contract

Every part relies on these, so a change that breaks one breaks the loop:

- **A proof is never replaced.** Each round is a new file named `<title> - proof <n>.pdf`. E-ink devices tie marks to a file's name. A reading copy is the opposite: it keeps one name and is rewritten in place, and a marked copy is kept before it's rewritten. Only a file the sent record names (`pdf_path` on disk, `pdf_id` in Drive) is rewritten; a same-named PDF that isn't Freehand's is left alone and the copy is placed as `<title> (2).pdf`.
- **Every page names its source, round and version** in the footer, so every mark maps back.
- **The record and snapshot are written once** (`SentRecord` in `src/core.ts`, and `<record>.md`) and never changed. Marks are read against the snapshot.
- **Nothing is applied until the Done box is ticked.** Applying writes `<record>.applied.json`.
- **The person's words are theirs.** Clear edits are applied, and everything else waits for a yes.
- **Private stays private.** Pictures of handwriting are temporary, and state holds no content.

## A new command or option

When the change needs a command, or an option on one:

1. **Write its notes first,** in the comment the script opens with: the usage lines, then each option and what it does.
2. **Add it to `COMMANDS`** in `cli/freehand.ts`, under the group for what it's for. Reuse a word that already means the same thing (`--out`, `--state`, `--config`, `--json`) before making a new one, and never give one word two meanings.
3. **Teach it in a guide and in a skill,** in the same change.
4. **Run `npm run docs:generate`** and commit what it writes: the commands and skills references, and `llms.txt`.

## 4. Test it on the real thing

1. **Unit tests for the new part.** Pure logic goes in `src/` with a `*.test.ts` beside it. `npm run check` runs everything, and fails if `script/dist/` or the generated docs are stale, or if a skill and a guide have fallen out of step with the commands. `npm run docs` builds the docs and checks every link.
2. **One real round on the device:** send a short proof, mark it with a deletion, an insertion and a margin note, tick Done, sync, and apply it. Look at the result. A change isn't done until a mark made on the device lands in the source.
3. **Write down what you learned** about the device in `docs/connectors.md`, with the date: what syncs, what the file names look like, and what doesn't work.

## 5. Share it back

If the change would help others (a reader for another e-ink device, a notes system, a source), offer it upstream as a pull request: `gh pr create --repo savdevarney/freehand`. Keep it to the new files and a setting to pick them, with the README's table updated and a line in `docs/connectors.md`. Changes that are only about their own taste stay in their fork.
