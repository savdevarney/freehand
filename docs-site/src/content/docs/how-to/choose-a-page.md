---
title: Choose a page
description: Pick the page a document is laid out on, by where you want to write and how you want it to read.
sidebar:
  order: 3
---

Every PDF Freehand makes is laid out for a pen. The page it uses depends on what you plan to do with it, and you say so in a few plain words.

## Pick by what you're doing

| You want to | Say | You get |
|---|---|---|
| Read closely and write notes beside it | `study` | a wide margin for notes |
| Read straight through | `article` | even margins and larger type |
| Mark up a draft | `edit` | the margin, and double spacing to write between the lines |
| Write under each heading (an agenda, questions) | `worksheet` | room under each section |
| Fit more on a page | `reference` | small type, tight lines |

With nothing said you get `study`. A proof needs somewhere to write your edits, so it takes `study`, `edit` or `worksheet`.

## Change one thing

Add a word after the preset:

- **Larger or smaller:** `small`, `medium`, `large`, `huge`. `article huge` is large print.
- **Line spacing:** `tight`, `normal`, `open`, `double`.
- **Left-handed:** `left` puts the notes margin on the left.
- **A margin, or none:** `margin`, `no-margin`. **Room under sections, or none:** `room`, `no-room`.

So `study large left` is the study page, larger, with the margin on the left. The [page reference](/docs/reference/page/) has every word.

## Say it where you send

**A Google Doc.** In the Freehand panel, pick it from the **Page** menu before you click send. Or add it to the Doc's tag in Drive:

```text
freehand: copy, folder: articles, page: article
freehand: proof, page: edit
```

**A markdown file.** On the command line:

```sh
freehand render notes.md --mode copy --page "article large" --title "My notes" --source "notes.md" --place "<your drive>"
```

Or in the file itself, so it's laid out the same way wherever it's sent from:

```yaml
---
freehand: {page: worksheet}
---
```

**A repo.** In its `paper.yml`, for the whole repo or for some files:

```yaml
page: study
copies:
  - docs/**/*.md
  - {glob: docs/quizzes/*.md, page: worksheet}
```

**By asking your AI.** Say "send this to my Supernote as an article" or "as a worksheet, large".

## Set your usual page

Put the words you always want in `freehand/settings.json`, in your Drive:

```json
"page": "study left"
```

They stay on top of whatever preset a send picks. With `"page": "large left"`, a Doc sent as `article` comes out as `article large left`.

## Name your own

If you keep typing the same words, give them a name in `settings.json`:

```json
"presets": { "recipe": "article huge", "minutes": "worksheet left" }
```

Then `page: recipe` works anywhere, and your presets appear in the panel's **Page** menu.

## When a copy's page changes

A reading copy is rewritten in place, so a new page moves the words under any marks you've already made, as a change to the source does. For a markdown copy, Freehand keeps the marked one in `freehand/kept/` first. A Google Doc's copy is rewritten as it is, so read your notes off it before you change its page.
