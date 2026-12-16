<picture><source media="(prefers-color-scheme: dark)" srcset="../brand/freehand-mark-dark.svg"><img src="../brand/freehand-mark.svg" alt="Freehand" width="48"></picture>

# Extending Freehand: more devices, formats and places

Freehand is one loop: **words go out to paper, your handwriting comes back, and an AI hands it back as edits
and notes.** Everything that differs between one person's setup and another's sits at a few seams.
To support something new, you add a piece at one seam and leave the loop alone.

![Where things plug in: a device, a way in and a page on one side; a place, a trigger and a way back on the other; the loop in the middle stays the same.](images/seams.svg)

| Seam | Today | Add one to support | Start in |
|---|---|---|---|
| [**A device**](#a-device) | Supernote; a reMarkable (early preview) | Boox, Kindle Scribe, Kobo Elipsa, any e-ink device that syncs a folder | `src/devices/` (a folder, and an entry in `src/devices/index.ts`) |
| [**A way in**](#a-way-in-what-you-send) | Google Docs, markdown, web articles | Notion, Word, EPUB, a CMS, email | `skills/convert/`, `skills/send/clip.ts` |
| [**A page**](#a-page-how-it-looks-on-paper) | Freehand's PDF layout | a repo's own look, a book layout, slides | a renderer named in `paper.yml` |
| [**A place**](#a-place-how-files-reach-the-device) | Google Drive (in the cloud, or synced to disk) | Dropbox, OneDrive, iCloud, a USB folder, a device's own cloud | `src/place.ts` `Store`, `cli/place.ts` |
| [**A trigger**](#a-trigger-noticing-and-acting) | Drive's change list, a synced folder, a git push | file events, webhooks, a phone shortcut | `cli/watcher.ts` `Source` and `Action` |
| [**A way back**](#a-way-back-where-the-pen-lands) | a pull request, a Doc's edits, notes in markdown | Obsidian, Notion, a Google Doc, another AI agent | `skills/apply/`, `skills/read/` |

Every seam is a small interface or a file contract with tests beside it. Nothing needs a framework.

## What every piece keeps

Whatever you add, the loop relies on these. A change that breaks one breaks it for everyone:

- **A proof is never replaced.** Each round is a new file, `<title> - proof <n>.pdf`, because e-ink
  devices tie marks to a file's name. A reading copy is the opposite: it keeps one name and is
  rewritten in place, so the marks stay beside it.
- **Every page names its source, round and version** in its footer, so every mark maps back.
- **The record and snapshot are written once** (`SentRecord` in `src/core.ts`, and `<record>.md`).
  Marks are read against the snapshot.
- **Nothing is applied until the Done box is ticked.**
- **The person's words are theirs.** Clear edits are applied, and everything else waits for a yes.
- **Private stays private.** Pictures of handwriting are temporary; state holds nothing the pages say.

## A device

A device is one **profile** (`Device` in `src/devices/device.ts`), kept in `DEVICES` in
`src/devices/index.ts`, and chosen by `settings.json`'s `tablet` (a Supernote when it says nothing):

```ts
interface Device {
  name: string                              // 'supernote'
  page: { width: number; height: number }   // the screen, in inches: what a page is laid out for
  folders: { notebooks: string; documents: string }   // inside the synced drive, or on the device itself
  inkFiles(name: string): boolean           // which synced files mean new ink
  marksFor(pdfName: string): string[]       // the files that hold a PDF's marks, in its folder
  marksOf(name: string): string | null      // the PDF a marks file belongs to, or null
  sends?: 'drive' | 'direct'                // through a synced folder (default), or to the device itself
  reader: Reader                            // turns its files into pages and marks, and may list its documents
}
```

There are two profiles: the Supernote's (`src/devices/supernote/`), and the **reMarkable's**
(`src/devices/remarkable/`, an [early preview](proposals/remarkable.md)). The reMarkable is the
one that shows the seams: it syncs no folder of yours, keeps a document as a folder of files named
by id with the name you see inside a `.metadata` file, keeps a PDF's ink inside its document rather
than beside the PDF, and is sent to through its cloud or a cable. Its facts are
`src/devices/remarkable/files.ts`.

| What | Where | For a Supernote |
|---|---|---|
| The screen's size (the presets and the words that change a page are the same for every device) | `page`; `pageLayout` in `src/core.ts` takes a screen | 6 × 8 in |
| Its folders inside the synced drive | `folders`: `freehand init` writes them to `settings.json` and the config | `Supernote/Note`, `Supernote/Document` |
| Which synced files mean "new ink" | `inkFiles`, used by the watcher and every folder scan | `.note` notebooks, `.mark` files beside PDFs |
| Where a PDF's marks are | `marksFor` and `marksOf`: placing a copy (`keepMarked` in `src/place.ts`), the marks commands, the watcher | `<pdf>.mark`, beside the PDF |
| Reading a notebook's pages and the marks on a PDF | `reader`: `Reader.notebook` and `Reader.marks` in `src/devices/device.ts` | `src/devices/supernote/` |
| Finding its documents in a folder, by the names the person sees | `Reader.list`, which a device whose files are named by id has; without it, a document is a file in the folder | none: its documents are its files |
| How a PDF gets there | `sends`: a synced folder (`src/place.ts`'s disk store, the default), or the device itself (`cli/place.ts`'s `openTablet`, with a store of its own) | a synced folder |

A Supernote's facts are `src/devices/supernote/files.ts`, kept apart from its reader so the freehand
script can carry them without it.

**To add one:**

1. **Learn how it syncs.** Which folder it syncs to, what a notebook and a marked PDF look like on
   disk, and whether marks live inside the PDF or beside it. Write it in `docs/connectors.md` with the date.
2. **A reader first.** One folder, `src/devices/<device>/`, beside the Supernote's, that turns the
   device's files into what `src/devices/device.ts` asks for (`Reader`). A reader is handed a
   **document** (`DeviceDocument`): a small handle that lists its files and reads each one. A
   Supernote's is a single file; a device that keeps a notebook as a folder of files gives all of them. It
   returns:
   - a notebook's pages: each one's picture, its id, and a fingerprint of its ink. The rest is
     for devices that have it, and empty otherwise: the notebook's own id (how a renamed notebook
     is known again), the ink without the page's template, its layers, where the writer's
     headings and keywords are, and the links they made;
   - the marks on a PDF: for each marked page, its number and a picture of the ink.

   A reader is also handed `warn`, for anything a person should know that didn't stop the reading
   (the Supernote's reads a file newer than it knows the same way, and says so).

   Everything after the reader is shared and never sees the device's format: the page tracker
   (`src/ink/pages.ts`: the state folder and statuses, holding nothing the pages say), the marks
   reader (`src/ink/marks.ts`: pen from highlighter, the ink over the PDF's page, the words
   underlined) and the commands' JSON, so every skill works unchanged.

   Many devices export an annotated PDF. Then `Reader.marks` only needs a picture of each page.
3. **Its profile:** an entry in `DEVICES` (`src/devices/index.ts`): its folders, `inkFiles`,
   `marksFor` and `marksOf` (the files that hold a PDF's marks, and the way back from one to its PDF),
   and its reader. Nothing else needs to know the names of its files.
4. **Its page,** if it isn't 6 × 8 in: the `page` of its profile.
5. **Tests** beside each piece (`*.test.ts`, or a small sample file for a reader), and one real
   round on the device: send a proof, mark it, tick Done, sync, apply. A device isn't supported
   until a mark made on it lands in the source. `src/devices/profile.test.ts` shows what a profile has
   to reproduce, and the tests of `placeEntry` (`cli/place.test.ts`) and `scanMarks`
   (`skills/apply/scan-marks.test.ts`) each run a made-up second device through the shared code.

**Two places for one device.** A Supernote syncs both ways through one folder, so `drive:` in the config
is where PDFs go and where ink comes back. A device that is `sends: 'direct'` (a reMarkable) separates
them: PDFs go to the device through a store of its own (its cloud or a cable, chosen by `settings.json`),
`drive:` is only where Freehand keeps its records, and ink is read from the folder `notebooks:` and
`marks:` name (the desktop app's copy, which is read and never written).

**Not built yet:**

- A way to follow a **reMarkable's own folder with `freehand watch`** is only facts so far: `inkFiles`
  names the desktop app's `.metadata` files, and nothing has run the watcher against them.
- A device whose documents have **no stable id** (a PDF's marks are remembered by its folder and name,
  so a rename starts them again).
- A second **way to read back** for a device with no desktop app (fetching an `.rmdoc` over the cable
  or the cloud is written, in `src/devices/remarkable/send/`, but no command uses it).
- A device other than the two, tried on a real tablet: neither the reMarkable's reader nor its ways of
  sending have run on one yet.

## A way in: what you send

Everything is sent as **markdown** or a **Google Doc**. A new source only has to arrive at one of them:

- **A conversion** (Notion, Word, a CMS): a new route in `skills/convert/SKILL.md`, ending in
  markdown or a Doc. Keep its images: tags (alt titles) are how they're found again.
- **A web page:** `skills/send/clip.ts` already turns an article into clean markdown with its images.
- **A tool** (`freehand clip`, say) when a route needs code. Add it to `COMMANDS` in `cli/freehand.ts`.

Then freehand-send takes it from there, with rounds, records and snapshots for free.

## A page: how it looks on paper

`skills/send/render.ts` turns markdown into Freehand's PDF. A repo can name its own renderer per
mode in `paper.yml` (`renderers:`). It runs your command and you print
`{"pdf": "<path>", "pages": <n>}` as your last line. Freehand still names, places and records the
PDF. A layout everyone could use (a book layout, a two-column paper) can come upstream as a renderer
beside `render.ts`, picked by a setting.

## A place: how files reach the device

Placing a PDF follows one set of rules (`src/place.ts`), written against a **`Store`**: find a
folder, find or make a child, find a file, create, replace, copy. Two stores exist:

- **`driveStore`** in `script/paper.ts`: Google Drive, from the freehand script.
- **`diskStore`** in `cli/place.ts`: a folder on disk. This already covers **any sync app**
  (Dropbox, OneDrive, iCloud Drive, Syncthing) as long as it keeps the device's folders on your
  computer: `freehand init --drive <that folder>`.

A new store (a device's own cloud, say) implements `Store` and runs the same tests as the disk one
(`cli/place.test.ts`): a proof is a new file, a copy goes over its old one, a marked copy is kept first.

**Where this is going.** Today, Google Drive is the only cloud Freehand reaches with every computer
off, through the freehand script. Any other cloud works through a sync app on your computer, so the
computer has to be on. The next step is a slimmer script: Google becomes one connector among
several, each doing the same small job (tell me what changed, give me this file, put this file
here), so Dropbox or OneDrive can run with the laptop shut too. The plan, and the Google limits that
shape it, are in [proposals/slim-script.md](proposals/slim-script.md). If you'd like to build a
connector for your cloud, open an issue: it's one of the most useful things to add.

## A trigger: noticing and acting

`freehand watch` is three small interfaces in `cli/watcher.ts`: a **`Source`** lists what changed, a
**`Watcher`** decides when (the shared rules in `src/watch.ts`: wait for the folder to go quiet,
never act twice), and an **`Action`** does the work. A new trigger is a new `Source` (file-system
events, a webhook) or a new `Action` (a different agent, a notification). Wire it in `cli/watch.ts`,
and test it with the fakes the existing tests use.

## A way back: where the pen lands

- **Marks on a proof** become edits through freehand-apply (`skills/apply/SKILL.md`): a pull request,
  a Doc edited in place, or a file. What marks mean is in `skills/apply/marks.md`; add a section for
  your own conventions rather than changing the shared ones.
- **Notebook pages** become notes through freehand-read (`skills/read/SKILL.md`). Its step 3 says how
  a notes system files a note, a todo and a link. Obsidian, Notion or a Google Doc is a new
  description there, not new code.
- **Another AI agent:** the skills are plain [Agent Skills](https://agentskills.io) folders.
  `freehand skills --to <its skills folder>`.

## Upstream or in your fork?

Upstream, if it helps others: a device, a source, a store, a notes system. Keep it to new files and
a setting that picks them, with tests, the table at the top of this page, and a line in
`docs/connectors.md`. Your own taste (your marks, your folders, your page) stays in your fork or your
settings. [`CONTRIBUTING.md`](../CONTRIBUTING.md) has the steps; the freehand-adapt skill walks an
AI agent through a change.
