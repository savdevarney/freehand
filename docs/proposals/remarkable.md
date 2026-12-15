# A reMarkable, and what it does to the seams

A proposal. Status: agreed (2026-12-14). reMarkable is Freehand's next device; the code is being written from the open readers' code, untested on a tablet. The device profile is built (all four Breaks), the reader, the listing of the desktop app's folder, `freehand init`, `pair` and `status`, and sending through the cloud or the cable are written; none has run on a tablet. A tester (Kate) has a new reMarkable.

## Why this one

Freehand says a device is a piece at one seam ([extending.md](../extending.md)). Only the Supernote
has ever filled it, so the seam has only been shaped by one device. A reMarkable is the hardest
fair test: it syncs nothing to a folder of yours, keeps a document as a folder of files named by
id, and keeps marks per page, not beside the PDF. If it fits without special cases, the next
device will too.

**For the person, it has to be dead simple:** install Freehand, install reMarkable's desktop app
and sign in, run `freehand init`. No developer mode, no subscription, no tokens to copy.

## How a reMarkable keeps things

There is no official API or developer program for the files. Everything here is from open
projects that read them, chiefly [remarkable-mcp](https://github.com/SamMorrowDrums/remarkable-mcp)
(read 2026-12-14) and [rmscene](https://github.com/ricklupton/rmscene). Check each against Kate's
device before building on it.

- **A document is a folder, named by an id.** Beside it, `<id>.metadata` (the name you see, its
  folder, when it changed) and `<id>.content` (the file type, and the list of pages with their own
  ids). In the folder, one `<page id>.rm` per page with ink. A PDF is `<id>.pdf`, and `.content`
  maps its pages to the ink pages (pages can be added between a PDF's pages).
- **Ink is the v6 `.rm` format.** Open readers: rmscene (Python), with Go and Rust ports that
  also read the Paper Pro's colours.
- **Each page says its own size.** A `.rm` page carries its paper grid: 1404 × 1872 on a
  reMarkable 2, 1620 × 2160 on a Paper Pro. Both are 3 : 4, the same shape as Freehand's 6 × 8 in
  page, so a proof laid out today fits a reMarkable's screen as it is. Ink's x is measured from
  the middle of the page; over a PDF, one unit is 0.3177 pt (reMarkable 2) or 0.3144 pt (Paper Pro).
  The Paper Pro Move isn't in that table yet.
- **Which ink page is which PDF page** is in `.content`: `cPages.pages[i].redir.value` (newer
  documents), or a flat `redirectionPageMap` (older ones, and many imported PDFs). A page with no
  PDF page under it is one the writer added.
- **A new document is four small files:** `.content`, `.metadata`, `.pagedata` (a line per page)
  and the PDF. remarkable-mcp's cloud upload builds exactly these, then adds the document to the
  account's index, which the server accepts only if nobody else changed it since (it retries).
- **Ways to the files:**
  - **The desktop app's own copy.** reMarkable's desktop app keeps what it has synced in a folder
    on the computer (a Mac: `~/Library/Containers/com.remarkable.desktop/Data/Library/Application
    Support/remarkable/desktop`). Reading it needs nothing but the app, signed in. Writing to it
    would go behind the app's back and can damage its copy: read only.
  - **USB web page** (Settings → Storage): list, download, upload over a cable.
  - **The cloud**, through an unofficial client of a private protocol. It needs the paid Connect
    plan for this use, and its writes broke in 2026 when the protocol changed.
  - **SSH**, which needs developer mode, and that resets the tablet.
- **The tablet can open files from Google Drive, Dropbox and OneDrive** through its own
  integrations. Whether a folder can be followed, or each file is fetched by hand, is to check.

## The stress test, seam by seam

### Holds

- **A page** (`src/core.ts`): both reMarkables are 3 : 4 like Freehand's page, so a proof needs
  no new layout to fit; only its type size might want a preset for the bigger screen.
- **A way in** and **a way back**: nothing here knows the device. They see markdown, a PDF, and
  pictures of pages.
- **What every piece keeps**: proofs as new files, the footer naming source and round, the Done
  box read from the page's picture, private stays private. All of it works on pictures, so it
  holds.
- **The shared readers after the device** (`src/ink/pages.ts`, `src/ink/marks.ts`): they take
  `InkPage` pictures. A reMarkable gives page ids (good for the page tracker), layers and tags;
  it has no keywords or headings, which the interface already allows to be empty.

### Bends

- **The device profile isn't built.** A device's facts are in five places (`PAGE`, `DEVICES`,
  `wantedFile`, `readerFor`, `findDrives`). extending.md already plans one `Device` object; build
  it first, as a refactor the Supernote's tests prove.
- **A trigger** (`cli/watcher.ts`): `FolderSource` lists files by extension (`.note`, `.mark`). A
  reMarkable changes a `.rm` deep inside an id folder, or its `.metadata`. The `Source` interface
  is right; it needs a source that reports *documents* that changed, from the device.

### Breaks

1. **Done (2026-12-14).** **A reader gets one file.** `Reader.notebook(file: Uint8Array)` and `Reader.marks(file)` take one
   file's bytes. A reMarkable document is a folder plus two files. **Change:** a reader takes a
   document: a small handle that can list and read its files (for a Supernote, the one file).
2. **Done (2026-12-14).** **Marks are found by a name beside the PDF.** `<pdf>.mark` is written into `place.ts`
   (keeping a marked copy), `skills/apply/read-marks.ts` and `scan-marks.ts`, the apply skill,
   `pages.ts` and the watcher's `.mark` filter. **Change:** the device answers "where are the marks
   for this PDF?", and "keep a marked copy" copies whatever it says belongs together.
3. **Done (2026-12-14).** **Files are known by their names.** Proofs are found as `<title> - proof <n>.pdf` in a folder.
   A reMarkable names files by id; the name you see is in `.metadata`, and so is the folder.
   **Change:** a device lists its documents as name, folder, kind, changed-at and a handle.
   Built as `Reader.list`: a device that has one is read through it (`ListedDocument`), and one that
   doesn't is its folder's files, as a Supernote's are, byte for byte as before.
4. **Done (2026-12-14).** **Sending and reading back share one place.** `drive:` in the config is both where PDFs go and
   where ink comes back, because a Supernote syncs both ways through one folder. A reMarkable's
   ink comes back through the desktop app's copy, which must not be written to. **Change:** a device
   names a place to send to and a place to read from, which may be the same. Built: `sends: 'direct'`
   in a device's facts, `settings.json`'s `remarkable.send` (`cloud` or `usb`) for where PDFs go, and
   `notebooks:` and `marks:` in the config for where ink is read from.

None of the four is reMarkable-only: a Boox or a Kindle Scribe breaks the same ones.

## The order to build it

1. **The device profile**, as extending.md describes, with the four changes above made in the
   Supernote's terms first (a document of one file, marks beside the PDF, a folder listing, one
   place both ways). No change in behaviour; every test still passes. This is the real test of
   the seams, and worth doing whatever happens next.
2. **Read a reMarkable notebook** from the desktop app's copy: a reader on a v6 `.rm` reader in
   TypeScript (port from the Go one, or a small dependency if a good one exists), page ids from
   `.content`, pictures through the shared code. `freehand init` finds the app's folder the way it
   finds Google Drive's.
3. **Read the marks on a PDF** the same way, using `.content`'s page map.
4. **Send.** The open question (below). Until it's settled, Freehand puts the PDF in a folder the
   tablet can open (Google Drive), and the person opens it there.

## For Kate

To check, in this order (each is a few minutes):

1. Which model: Paper Pro, Paper Pro Move (the one we know least about), or a reMarkable 2? Which software version
   (Settings → About)?
2. Does she have Connect, and does she want it?
3. Install the desktop app on her computer and sign in. Does it show her documents?
4. On the tablet, can she open a PDF from Google Drive? Does it stay linked to Drive, or become a
   copy on the tablet? Can it follow a folder?
5. Write a page in a notebook and mark up a PDF, wait for the desktop app to sync, then send the
   two document folders from the desktop app's copy (never anything private: a test page only).

## Not known yet

- Whether the desktop app keeps every document on disk, or fetches some only when opened.
  remarkable-mcp says the folder mirrors the tablet's store while the app runs; check it on Kate's.
- How a PDF opened from Google Drive syncs back, and where its ink lives.
- The Paper Pro Move's paper grid and scale.
- Whether the cloud needs Connect for an upload. remarkable-mcp's README says its cloud mode does.
- Whether rewriting a reading copy in place keeps its marks on a reMarkable, as it does on a
  Supernote.
