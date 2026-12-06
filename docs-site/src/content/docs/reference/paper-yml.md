---
title: paper.yml
description: Every key in a repo's paper.yml, which says what goes to your e-ink device and who sends it.
sidebar:
  order: 3
---

A repo's `paper.yml`, at its root, says which of its markdown files go to your device, as reading copies or as proofs, and how the marks come back. Every key is optional. An empty file sends nothing.

:::note
This page is written by hand from `readPaper` in [`skills/send/send-to-paper.ts`](https://github.com/savdevarney/freehand/blob/main/skills/send/send-to-paper.ts), the code that reads the file. Unlike the [commands](/docs/reference/commands/) and the [watch config](/docs/reference/config/), it isn't generated yet, because that code checks the file by hand and there is no schema to make it from.
:::

## Keys

| Key | Type | Default | What it does |
|---|---|---|---|
| `copies` | list | none | Reading copies, kept current on the device. Each entry is a folder (`docs/`, every markdown file under it), a glob (`docs/**/*.md`, `docs/*.md` for one level) or `{glob, folder, page}`, where `glob` can be a folder too. A copy is rewritten in place when its words, pictures, page or renderer change, so your marks stay beside it. Marks on a copy become notes. |
| `proofs` | list | none | Proofs to send, one round each. Each entry is a file or `{file, title, page}`. The line is removed from the file once it's sent. Without a `title`, a proof is called `<repo name> <the file's title>`. |
| `folder` | text | the copies folder in `settings.json` | Where this repo's copies land, as a path under the device's documents folder (`study/my-repo`). A path written from the top of Drive (`Supernote/Document/study/my-repo`) works too. A `{glob, folder}` entry in `copies` overrides it for those files. |
| `page` | text | your usual page | This repo's page, in [page words](/docs/reference/page/): `article`, `study large`. A `page` on a `copies` or `proofs` entry adds to it for those files, and a file's own frontmatter (`freehand: {page: worksheet}`) adds to both. When your laptop sends the repo, `page` in `settings.json` sits under all of them; a GitHub workflow can't read your settings, so say everything here. Not passed to a renderer of the repo's own. |
| `presets` | map | none | Page presets of this repo's own, by name: `{quiz: worksheet large}`. They add to the ones in `settings.json`. |
| `edits` | `pull-request` or `main` | `pull-request` | How a proof's edits come back to the repo: as a pull request, or straight to the main branch. |
| `renderers` | map | Freehand's own | A repo's own renderer for `copy`, `proof` or both. See below. |
| `drive` | map | from `settings.json` | Drive folders by full path and ID. Optional: the folders come from `settings.json`, so `paper.yml` needs no IDs. See below. |
| `follow` | list | none | Files to send a new proof round for whenever they've moved on. Read by your AI, not by Freehand's code: it checks each followed file once a day, and sends the next round only when the last is closed and the file has settled. |

## Example

```yaml
folder: study/my-repo
page: study
copies:
  - docs/**/*.md
  - {glob: docs/research/*.md, folder: study/research}
  - {glob: docs/quizzes/*.md, page: worksheet}
proofs:
  - docs/plan.md
  - {file: docs/launch.md, title: "my-app launch plan"}
edits: pull-request
```

## renderers

A repo whose pages should look their own way can name a renderer for each mode:

```yaml
renderers:
  copy:
    setup: cd tools/pdf && npm ci        # once, before rendering
    run: node tools/pdf/copy.mjs         # called as: <run> <file> --mode --title --round --date --out <dir>
    files: [tools/pdf/copy.mjs]          # its own files: a change to them sends every copy again
```

A renderer is the repo's own code, run on your computer. So when you send the repo yourself, with `freehand send`, it runs. The background watcher runs one only for a repo you have listed under `run_renderers:` in `~/.freehand/config.yml`:

```yaml
repos: [~/code/my-repo]
run_renderers: [~/code/my-repo]
```

Without that line the watcher stops at the repo and says so, and sends nothing from it.

`run` is required. It runs from the repo's root and must print, as its last line, `{"pdf": "<path>", "pages": <n>}`. A copy's renderer may add `"to": "<folder>/<name>.pdf"` (under the documents folder) to name the copy itself, and a proof's may add `"done_page"`. A copy is never renamed once it's on the device, so a renderer that names copies must keep giving the same name. Freehand still writes the record and the snapshot.

## drive

```yaml
drive:
  root: {path: Supernote/Document}           # the documents folder; this is the default
  proofs: {path: Supernote/Document/proofs, id: <folder id>}
  copies: {path: Supernote/Document/study, id: <folder id>}
  folders:                                   # other known folders, full paths
    - {path: Supernote/Document/articles, id: <folder id>}
```

A copy goes into the nearest known folder, and any missing folders below it are made.

## What a send leaves behind

Freehand keeps its note of what it has sent in the repo, in two files:

- **`freehand/paper.json`**: each copy's fingerprint (its words, its pictures, its page and the renderer) and each title's last round. A copy goes again only when its fingerprint changes.
- **`paper.yml`**: a line under `proofs:` is taken off once its round has gone.

Who commits them depends on who sent. The Send to paper workflow commits both itself, as `freehand-send`, which is why it needs `contents: write` and a branch it may push to. `freehand send` and `freehand watch` on your computer write the files and leave committing to you.

If the note is lost (a commit that never landed, a second checkout, a branch the workflow can't push to), nothing is sent twice. Every record in `freehand/sent` carries the same fingerprint, and whoever places a PDF checks it: a copy that hasn't changed is left as it is, and a proof with the same words as that title's last proof is not another round.

## Who sends a repo

`paper.yml` says what goes to paper. It doesn't say who sends it: that is decided where each sender is set up.

| Sender | Set up by | When it sends |
|---|---|---|
| You | nothing | `freehand send` in the repo, whenever you run it |
| The watcher | the repo under `repos:` in `~/.freehand/config.yml` | on each new commit, unless the repo has the workflow |
| The workflow | `.github/workflows/send-to-paper.yml` in the repo (`freehand add-repo`) | on each push |

An older `paper.yml` may have a `placed_by` key. It is still read for now: any value but `workflow` (`local`, usually) tells the workflow to leave the repo to a computer. `placed_by: workflow` does nothing. The key is going away, so delete the line, and remove the workflow file if your computer should be the one that sends.
