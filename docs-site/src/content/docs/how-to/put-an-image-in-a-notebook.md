---
title: Put an image in a Supernote notebook
description: Make a notebook with your images on its pages, to write on and around with the pen.
sidebar:
  order: 7
---

A PDF is for marking up. Sometimes you want the image in a **notebook** instead: a diagram to annotate, a photo to trace, a screenshot to think beside, with everything a notebook gives you (layers, headings, keywords, links). Freehand makes a new notebook with one page for each image.

:::caution[Experimental]
Supernote doesn't publish its notebook format. Freehand writes notebooks the way the device lays out its own, and checks each one reads back, but a device or a device update may still refuse one. It only ever makes a **new** notebook. It never changes one your device wrote.
:::

## Make the notebook

```sh
freehand supernote note diagram.png photo.jpg --out "Sketches.note"
```

Each image gets a page: PNG, JPEG, WebP, GIF or SVG. The file's name is the notebook's name on the device.

Say which Supernote it's for with `--device`:

| `--device` | For |
|---|---|
| `nomad` (the default) | Nomad (A6 X2) |
| `manta` | Manta (A5 X2) |
| `a6x` | A6 X |

For any other Supernote, or if a notebook doesn't open after a device update, give it a notebook your own device made and it copies that one's pattern:

```sh
freehand supernote note diagram.png --out "Sketches.note" --like "<your drive>/Supernote/Note/Any notebook.note"
```

## Choose where the image sits

**On the page**, with `--place`:

- `top` (the default): at the top, with room to write under it.
- `middle`: in the middle of the page.
- `fill`: over the whole page.

**In the page's layers**, with `--as`:

- `template` (the default): under everything, as the page's template. Your ink goes over it and the eraser never touches it.
- `ink`: on the main layer, as if you had drawn it.
- `layer`: on a layer of its own, under the main layer.

## Get it onto the device

Put the file in the Supernote's `Note` folder and sync. On a computer that syncs your drive, write it straight there:

```sh
freehand supernote note diagram.png --out "<your drive>/Supernote/Note/Sketches.note"
```

Or ask your AI: "put this image in a notebook on my Supernote". The `freehand-send` skill makes the notebook and uploads it.

## Good to know

- **Greys:** an image is drawn in black, white and the fifteen greys the device uses, so a photo loses some of its shading.
- **It's a notebook from then on.** Once you've written in it, [Freehand reads its pages](/docs/how-to/read-supernote-notebooks/) like any other notebook's.
- **If it doesn't open:** try `--like` with a notebook your device made. If that fails too, [open an issue](https://github.com/savdevarney/freehand/issues) with the output of `freehand supernote inspect` on a notebook your device made. It shows how the file is stored and nothing a page says.
