# The Supernote section

Everything Freehand knows about Supernote files is in this folder, and nothing outside it knows
the format. It is kept able to stand on its own, so it can become its own package and command
one day.

| File | What it does |
|---|---|
| `format.ts` | Reads a `.note` or `.mark` file's layout: its header, pages, layers, keywords, headings and links. |
| `notebook.ts` | Draws pages and reads what the device records beside the ink. This is the `Reader` the rest of Freehand uses (`../device.ts`), and `inspect`. |
| `write.ts` | Writes a new `.note`. Experimental. |
| `add.ts` | Adds pages to a `.note` the device wrote, at the end or after a page. Experimental. |
| `image.ts` | Puts an image on a page the size of a device's screen. |
| `cli.ts` | `freehand supernote`: `inspect` a file, make a `note` from images, or `add` images to a notebook. |
| `fixtures/` | Notebooks real devices wrote, for the tests, and `sample.ts`, which makes small ones. |

## The command

```sh
freehand supernote inspect <file.note | file.pdf.mark>
freehand supernote note <image>... --out <name.note> [--device nomad|manta|a6x] [--like <file.note>] [--as template|ink|layer] [--place top|middle|fill]
freehand supernote add <image>... --to <notebook.note> [--after <page>] [--as template|ink|layer] [--place top|middle|fill] [--out <copy.note>] [--backups <folder>]
```

The notes at the top of `cli.ts` are its usage, and say what each part does.

## Where it leans on the rest of Freehand

Three places, and a test keeps it to those (`write.test.ts`, the last one):

- `../device.ts`: the types of the `Reader` it implements;
- `../../ink/raster.ts`: a grey picture, and reading and writing PNG;
- `../../ink/text.ts`: two small text helpers.

Outside Node itself it needs one package, `@napi-rs/canvas`, and only to open images (`image.ts`).
A separate package would bring those three files along, or their few lines, and nothing else.

## Writing notebooks: what is known and what isn't

Ratta doesn't publish the format. Reading is checked against supernotelib page for page. Writing
is newer, and a written file only counts as right once a device has opened it:

- **Known:** a blank page packs to the very bytes devices write for one. A written notebook has
  the same keys in the same order as a device's own, reads back to the same pictures here, and is
  read by supernotelib 0.7.3 to the same pictures, pixel for pixel.
- **What a device has shown:** a Nomad (A6 X2) opened a notebook made from the `nomad` pattern on
  2026-12-05, with a photo and a diagram on its pages each way and a blank page. Every picture
  showed. `--as template`: the device took a template it has no name for. `--as ink`: the eraser
  does not take the picture off the main layer. `--as layer`: the layers panel shows the picture's
  layer and can hide it. The blank page writes like any other.
- **Not known yet:** what the lasso does to a picture on the main layer, whether the pictures are
  still there after the device saves the notebook and syncs it back, and anything at all on a
  Manta or an A6 X.

Each pattern in `write.ts` says which real file it was taken from and whether a device has opened
what it makes. When one has, say so there. `--like <a notebook from the device>` takes the pattern
from the device's own file, which is the surest match after a device update.

## Adding to a notebook the device wrote

`add.ts` is the one place that changes a person's own notebook, so it holds to more:

- **Nothing the device wrote is changed or moved.** A notebook ends with its footer, the list of
  where everything is. The new pages are written where that list was, and a new list after them.
  Every byte before the old list stays where it was; a test checks that on a real notebook.
- **A page added in the middle renumbers what is filed by page number:** headings, keywords and
  links, in the footer's keys, and a keyword's record too, written again beside the old one. This
  follows supernotelib's `merge`. A footer with a kind of key this doesn't know gets its pages at
  the end instead, where nothing is renumbered, and the result says so.
- **It checks itself.** The new file is read back and every old page compared with the old file,
  record and layers, byte for byte. A difference is an error and nothing is saved.
- **The command keeps a copy first** (`~/.freehand/backups`), and won't save if the notebook
  changed while it worked. It writes over the same file, so a drive keeps its history of it.
- **Not known until a device syncs one:** whether the device takes a notebook that changed on the
  drive, and what it does when the same notebook was also written in on the device since its last
  sync. So: sync before adding, and sync again before writing in that notebook.

Two rules for anything added here: what the device wrote is never changed or moved, only added
to; and a pattern comes from a real file, never from a guess.
