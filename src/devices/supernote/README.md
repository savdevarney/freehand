# The Supernote section

Everything Freehand knows about Supernote files is in this folder, and nothing outside it knows
the format. It is kept able to stand on its own, so it can become its own package and command
one day.

| File | What it does |
|---|---|
| `format.ts` | Reads a `.note` or `.mark` file's layout: its header, pages, layers, keywords, headings and links. |
| `notebook.ts` | Draws pages and reads what the device records beside the ink. This is the `Reader` the rest of Freehand uses (`../device.ts`), and `inspect`. |
| `write.ts` | Writes a new `.note`. Experimental. |
| `image.ts` | Puts an image on a page the size of a device's screen. |
| `cli.ts` | `freehand supernote`: `inspect` a file, or make a `note` from images. |
| `fixtures/` | Notebooks real devices wrote, for the tests, and `sample.ts`, which makes small ones. |

## The command

```sh
freehand supernote inspect <file.note | file.pdf.mark>
freehand supernote note <image>... --out <name.note> [--device nomad|manta|a6x] [--like <file.note>] [--as template|ink|layer] [--place top|middle|fill]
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
- **Not known until a device opens one:** whether the device accepts a template it has no name
  for (`--as template`), how the eraser and lasso treat a picture on the main layer (`--as ink`),
  and whether its layers panel is happy with a made Layer 1 (`--as layer`).

Each pattern in `write.ts` says which real file it was taken from and whether a device has opened
what it makes. When one has, say so there. `--like <a notebook from the device>` takes the pattern
from the device's own file, which is the surest match after a device update.

Two rules for anything added here: only ever make a new notebook, never change one the device
wrote; and a pattern comes from a real file, never from a guess.
