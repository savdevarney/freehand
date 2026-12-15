# The reMarkable section

A reader for reMarkable documents. **Written from the open readers' code and their sample files;
not yet tested on a reMarkable.** It is not wired in: nothing in Freehand imports this folder yet
(`src/devices/index.ts` doesn't name it), and the document-shaped reading it needs is waiting for
the device profile (see `docs/proposals/remarkable.md`).

| File | What it does |
|---|---|
| `rm.ts` | Reads one page's ink, the v6 `.rm` format: tagged blocks, the scene tree (layers), lines with their points, tool and colour, highlighted text, typed text, the paper size, and the CRDT ordering of all of them. |
| `draw.ts` | Draws a page to a grey picture at its paper size (x measured from the middle), pen and highlighter kept apart. |
| `document.ts` | Reads a document in xochitl's layout (`<id>.metadata`, `<id>.content`, `<id>/<page>.rm`, `<id>.pdf`) from a `DocumentFiles` (a list of names and a way to read one): a `Notebook`, or the `MarkedPage`s of a PDF. Also a folder, an `.rmdoc` and in-memory files as `DocumentFiles`. |
| `zip.ts` | Reads a zip (an `.rmdoc`) with Node's zlib: stored and deflated entries, no zip64. |
| `index.ts` | What the rest would import: `remarkable`, shaped like the other devices' `Reader` for an `.rmdoc`, and the document-based functions. |
| `fixtures/` | Four sample pages from rmscene (see `fixtures/NOTICE.md`), and `make.ts`, which builds small documents and zips for the tests. |

## What it reads

- **A notebook:** pages in `.content`'s order (`cPages.pages`, or the older `pages` list), each
  with its id, its tags (`pageTags`), a fingerprint of its ink bytes, its picture, and its
  layers (top first). A page with no `.rm` file is blank. A page taken out on the tablet
  (`deleted`) is left out. Created day, headings and links are empty: the files don't record them.
- **The marks on a PDF:** each page with ink, with its PDF page number from 1 (`redir.value` + 1,
  or `redirectionPageMap`, where -1 is a page the writer added). Added pages are left out with a
  warning. The picture is the page's ink at the size of the PDF's page in the ink's units (a PDF
  point is 0.3177 units on a reMarkable 2, 0.3144 on a Paper Pro), so `marks.ts` can fit the PDF
  page to it and the two line up. The caller says how big the PDF's pages are (`pdfPageSize`);
  with nothing said it is Freehand's own 6 x 8 in page.
- **Format versions:** version 6 in full. A newer version is read the same way and says so; a block
  type it doesn't know is skipped by its length and named. Version 5 and older (software before
  3.0) is **not supported**, and there is no renderer for it: a notebook still lists those pages,
  warns, and their `picture()` throws a sentence that says so, rather than looking blank.

## What is partial

- **Colour.** Pictures are grey. A colour is drawn as how dark it is, light ones kept dark enough
  to count as ink; a white pen lightens. The Paper Pro's own RGBA colours are read and used only
  for that.
- **Pens.** Width follows each point's own width. Pencils are drawn a little lighter, a highlighter
  or the shader as a broad mid-grey stroke, erasers not at all. No pen texture, pressure
  shading or calligraphy stroke.
- **Text.** Typed text is read in order (as plain text, from the page's text block) and given as
  `recognition()`. Its styles (headings, bullets), its place on the page, and its drawing are not
  read, so typed text is not in the picture. Highlighted text on a PDF is drawn as a highlighter.
- **Anchored layers.** Groups anchored to a text line (which move with the text) are drawn where
  their points say.
- **Page templates and PDF underlay** are not drawn: `picture()` is the ink alone.
- **Pages longer than the paper** (a page written past the end of the screen) are drawn as tall
  as their ink goes for a notebook, and cut at the PDF's page for marks.

## Where the format comes from

Both are MIT-licensed, and neither was run for this: their code and sample files were read.

- [rmscene](https://github.com/ricklupton/rmscene) (Rick Lupton, MIT): the v6 `.rm` format, its
  blocks, its CRDT ordering. Four of its sample pages are in `fixtures/`, with its licence.
- [remarkable-mcp](https://github.com/SamMorrowDrums/remarkable-mcp) (Sam Morrow, MIT): the
  document layout, how `.content` maps pages to a PDF's pages, the paper grids and the points per
  unit.

## Not sure of, until it is tried on a tablet

- That a page's `deleted` marker in `cPages` looks as it is read here (`deleted.value` above 0).
- That `pageTags` entries are `{ name, pageId }`.
- The points-per-unit of the Paper Pro Move, and whether the Paper Pro's own 0.3144 is right.
- Where the PDF sits under the ink when its page isn't the paper's shape: assumed centred on x with
  its top at y = 0, as remarkable-mcp draws it.
- How the desktop app's copy lays its folder out, and whether every document is on disk.
- That marks on a PDF opened from Google Drive keep to this layout.
