# The Supernote section

Everything Freehand knows about Supernote files is in this folder, and nothing outside it knows
the format. It is kept able to stand on its own, so it can become its own package and command
one day.

| File | What it does |
|---|---|
| `format.ts` | Reads a `.note` or `.mark` file's layout: its header, pages, layers, keywords, headings and links. |
| `files.ts` | What a Supernote is apart from how its files are read: its screen, its folders, which synced files are ink, and where a PDF's marks are (`<pdf>.mark`). |
| `notebook.ts` | Draws pages and reads what the device records beside the ink. This is the `Reader` the rest of Freehand uses (`../device.ts`), and `inspect`. |
| `write.ts` | Writes a new `.note`. Experimental. |
| `add.ts` | Adds pages to a `.note` the device wrote, at the end or after a page. Experimental. |
| `element.ts` | A picture as the device keeps one: an element in the page's list (`TOTALPATH`). Shown on a Nomad. |
| `image.ts` | Puts an image on a page the size of a device's screen. |
| `cli.ts` | `freehand supernote`: `inspect` a file, make a `note` from images, or `add` images to a notebook. |
| `fixtures/` | Notebooks real devices wrote, for the tests, and `sample.ts`, which makes small ones. |

## The command

```sh
freehand supernote inspect <file.note | file.pdf.mark>
freehand supernote note <image>... --out <name.note> [--device nomad|manta|a6x] [--like <file.note>] [--as element|layer|ink|template] [--at top|middle|fill]
freehand supernote add <image>... --to <notebook.note> [--after <page>] [--as element|layer|ink|template] [--at top|middle|fill] [--out <copy.note>] [--backups <folder>]
```

The notes at the top of `cli.ts` are its usage, and say what each part does.

## Where it leans on the rest of Freehand

Four places, and a test keeps it to those (`write.test.ts`, the last one):

- `../device.ts`: the types of the `Reader` it implements;
- `../facts.ts`: the type of what a device is, which `files.ts` fills in;
- `../../ink/raster.ts`: a grey picture, and reading and writing PNG;
- `../../ink/text.ts`: two small text helpers.

Outside Node itself it needs one package, `@napi-rs/canvas`, and only to open images (`image.ts`).
A separate package would bring those four files along, or their few lines, and nothing else.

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
- **What the device saved** (the same notebook, read after the Nomad synced it back): every
  template and picture is the same bytes as written, on pages that were written on and pages
  that weren't. It added its own header keys and a page. On the one page whose layers panel was
  opened, it wrote `LAYERINFO` again (as base64) and changed `LAYERSEQ` from
  `MAINLAYER,LAYER1,BGLAYER` to `LAYER1,MAINLAYER,BGLAYER`: Layer 1 can move down, the Main Layer
  up. So the device's own order has Layer 1 **over** the Main Layer, and the order written here
  (Main over Layer 1) lasts only until the panel is used. To keep a picture under the pen's ink,
  `LAYERINFO` has to say so the device's way, which needs a notebook where the device itself moved
  Layer 1 below the Main Layer.
- **Adding to the device's own notebook** (a Nomad, 2026-12-05): the Nomad took a notebook that
  had two pages added on the drive, one at the end and one after page 1, and showed all five
  pages, the new ones on the notebook's dotted template. Pen ink over a picture on Layer 1 shows
  on top, and still does after the layer is hidden and shown, and after Layer 1 is moved below the
  Main Layer in the panel: for ink over a picture, the order of the two makes no difference to see.
- **White is see-through, whatever its code.** Those two pictures stored their own white as the
  device's white ink (`0x65`) to cover the dots. The Nomad showed the dots through it all the same,
  so that was taken out: white is the see-through code, and what is read here matches the device.
- **Pictures the device keeps, and pictures it doesn't** (a Nomad, 2026-12-14): when a plugin
  writes to a page, the device draws every layer of it again, the template too, from the page's
  list of elements (`TOTALPATH`). A picture Freehand only painted into a layer (`--as layer`,
  `ink` or `template`) has no element, so it was wiped; the device's own saves, writing with the
  pen, kept it. A picture the device was given is an element of kind `bitmap` with the picture in
  it as PNG, and is drawn on the main layer. `element.ts` writes one laid out byte for byte like
  the six such elements in a Nomad's notebook, and is the default on a Nomad and a Manta. A
  Nomad opened a notebook of two such pages on 2026-12-14 and showed both pictures. After Ask
  Agent was asked a question from a page, the picture stayed and the agent could see it, and the
  device's save kept each element byte for byte, with the new ink after it. The Manta's digitizer comes from its pen strokes in `fixtures/`;
  no picture element from a Manta has been seen. Nothing is known of an A6 X's, so it gets a layer.
- **Not known yet:** what the lasso does to a picture on the main layer, what the device does when
  a notebook changed on the drive and on the device between syncs (a Nomad reports a sync
  conflict and offers to merge; what the merge keeps is unchecked), and anything at all on a Manta
  or an A6 X.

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
- **A new page has the template of the page it follows** (the first page's, when it goes first):
  the same `PAGESTYLE` and `PAGESTYLEMD5`, and a background record that is that page's own bytes
  again, pointing at the template's picture where it already is. Nothing is stored twice. Only
  `--as template` gives the page a template of its own.
- **It checks itself.** The new file is read back and every old page compared with the old file,
  record and layers, byte for byte. A difference is an error and nothing is saved.
- **The command keeps a copy first** (`~/.freehand/backups`), and won't save if the notebook
  changed while it worked. It writes over the same file, so a drive keeps its history of it.
- **A Nomad takes a notebook that changed on the drive** (2026-12-05, above). Not known: what it
  does when the same notebook was also written in on the device since its last sync. So: sync
  before adding, and sync again before writing in that notebook.

Two rules for anything added here: what the device wrote is never changed or moved, only added
to; and a pattern comes from a real file, never from a guess.
