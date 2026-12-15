---
title: Put an image in a Supernote notebook
description: Make a notebook with your images on its pages, to write on and around with the pen.
sidebar:
  order: 7
---

A PDF is for marking up. Sometimes you want the image in a **notebook** instead: a diagram to annotate, a photo to trace, a screenshot to think beside, with everything a notebook gives you (layers, headings, keywords, links). Freehand makes a new notebook with one page for each image, or adds the image as a new page of a notebook you already have.

:::caution[Experimental]
Supernote doesn't publish its notebook format. Freehand writes notebooks the way the device lays out its own, and checks each one reads back, but a device or a device update may still refuse one. So far a Nomad has opened them; a Manta and an A6 X haven't been tried. Making a **new** notebook never touches the ones your device wrote. [Adding a page](#add-it-to-a-notebook-you-already-have) to one of those is newer still: read its cautions first.
:::

Only images go in for now. To put words on a page, make them an image first: an SVG works. Typed text that the device can edit comes from [Ask Agent](/docs/devices/supernote/set-up-ask-agent/), on the device itself.

:::tip[For your AI]
The `freehand-send` skill is this guide written for an agent. `freehand skills` gives it to yours: see [skills](/docs/reference/skills/).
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

- `element` (the default, on a Nomad or a Manta): the way the device keeps a picture it was given, on the main layer and in the page's list of what is on it. The device draws the page again from that list whenever something rewrites it (a plugin, or the device itself), so the picture stays, and Ask Agent can see it. Shown on a Nomad; a Manta hasn't opened one yet. Other models get `layer`.
- `layer`: on a layer of its own, over the page's template. Your ink shows over it, and you can hide it from the layers panel.
- `ink`: on the main layer, with your ink. On a Nomad the eraser leaves the picture alone here too.
- `template`: as the page's template, in place of the one the page would have had.

`layer`, `ink` and `template` only paint the picture on. A Nomad keeps it through its own saves, but a plugin that writes to the page can wipe it.

A template's dots or lines show through the white parts of an image, as they would through anything you drew.

## Get it onto the device

Put the file in the Supernote's `Note` folder and sync. On a computer that syncs your drive, write it straight there:

```sh
freehand supernote note diagram.png --out "<your drive>/Supernote/Note/Sketches.note"
```

Or ask your AI: "put this image in a notebook on my Supernote". The `freehand-send` skill makes the notebook and uploads it.

## Add it to a notebook you already have

To put the image on a new page of a notebook you're already writing in:

```sh
freehand supernote add screenshot.png --to "<your drive>/Supernote/Note/Meetings.note"
```

The new page goes at the end. To put it just after a page, name the page:

```sh
freehand supernote add screenshot.png --to "<your drive>/Supernote/Note/Meetings.note" --after 12
```

The pages behind it move up by one, and their headings, keywords and links move with them. Several images make several pages, in the order you give them. `--as` and `--place` work as above.

**The new page keeps the notebook's template.** It has the template of the page it follows: dots, lines, or one of your own. The image sits over it, and the template shows through the image's white. With `--as template` the image takes the template's place on that page instead.

:::caution[Sync before, and sync after]
Sync your Supernote **before** you add, so the notebook on your drive has everything you wrote. Sync it again **after**, before you write in that notebook, so the device has the new page. If the device and the drive both change a notebook between syncs, one of the two can lose.
:::

What Freehand does to keep your pages safe:

- **It changes nothing you wrote.** Your pages stay exactly as the device stored them. Only the notebook's list of pages is written again, with the new page in it.
- **It checks before it saves.** Every page that was there is compared with the notebook as it was. If anything differs, nothing is saved.
- **It keeps a copy first**, in `~/.freehand/backups`, named for the notebook and the time. To go back, copy that file over the notebook.

To try it without touching the notebook, add `--out "Copy.note"`: the result goes there and the notebook is left alone.

Or ask your AI: "put this screenshot in my Meetings notebook, after page 12".

## Good to know

- **Greys:** an image is drawn in black, white and the fifteen greys the device uses, so a photo loses some of its shading.
- **It's a notebook from then on.** Once you've written in it, [Freehand reads its pages](/docs/devices/supernote/read-supernote-notebooks/) like any other notebook's.
- **If it doesn't open:** try `--like` with a notebook your device made. If that fails too, [open an issue](https://github.com/savdevarney/freehand/issues) with the output of `freehand supernote inspect` on a notebook your device made. It shows how the file is stored and nothing a page says.
