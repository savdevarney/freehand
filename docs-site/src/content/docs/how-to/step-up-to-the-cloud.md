---
title: Step up to the cloud
description: What the freehand script and GitHub Actions add to a local setup, and how to move over one piece at a time.
sidebar:
  order: 10
---

Everything in the tutorials runs on your computer: you send from it, your sync app carries the PDFs, and your marks are read from the folders on disk. That's a whole loop, for a Google Doc as much as for a file in git, and you can stay there.

The cloud adds the things a computer can't do while it's shut, and the things that only happen inside a Google account. You can take one piece and leave the rest.

:::tip[For your AI]
The `freehand-setup` skill is this guide written for an agent. `freehand skills` gives it to yours: see [skills](/docs/reference/skills/).
:::

## What each piece adds

| You want | Add | It needs |
|---|---|---|
| A Google Doc sent from a line in its description, with no download, laid out by Google's own export | The freehand script | A Google account |
| The Freehand panel in every Doc | The freehand script | The same |
| A repo sent on every push, with the laptop shut | Send to paper, in GitHub Actions | The script, and a token for that one repo |
| Notebook pages read when you sync, with the laptop shut | A workflow in your notes repo | The script, a read-only Google service account, and an API key if your AI reads them |
| Your AI sending a Doc from anywhere | The script's inbox | The script, and the Drive connector |

The **freehand script** is an Apps Script that runs as you, inside your Google account. It's the one part that's always on, and every other piece here leans on it. So it comes first.

## 1. Install the script

There are two ways, and they end in the same place:

- **[Install it with GitHub Actions](/docs/how-to/install-the-apps-script/)**, from a private repo of yours. Moving to a newer release is then a one-line change.
- **[Paste it](https://github.com/savdevarney/freehand/blob/main/script/README.md#install-copy-and-paste-about-five-minutes)** into script.google.com. About five minutes, with nothing to set up.

Your `freehand/settings.json` stays the one both sides read. `freehand init` wrote it with folder paths. The script also wants each folder's Drive ID: the [settings reference](/docs/reference/settings-json/) says where they go, and `freehand check-settings` checks the file before you put it back.

## 2. Send a Google Doc without downloading it

Open a Doc's **Details** in Drive and add `freehand: proof` to its description. Within five minutes the proof is on your device and the line says so. [Send a Google Doc, a markdown file or a web page](/docs/how-to/send-a-doc-or-file/) has the panel and the other ways.

Your marks come back the way they always did. `freehand marks scan` lists a Doc's proof beside the ones you rendered yourself, and [applying it](/docs/how-to/apply-a-proof/) edits the Doc in place.

## 3. Move a repo to GitHub Actions

For a repo that should be sent on every push, whether or not your computer is on:

1. In a checkout, run `freehand add-repo .` to add the workflow.
2. Change `placed_by: local` to `placed_by: workflow` in its `paper.yml`. With `edits: pull-request`, a proof's edits come back as a pull request.
3. Give the script a token for that repo.

The steps are in [keep a repo's docs on paper](/docs/how-to/keep-a-repo-on-paper/#3b-send-from-github-actions). A repo is sent by your laptop or by the workflow, never both, and each repo chooses for itself. `freehand watch` leaves a repo alone once its `paper.yml` says `workflow`, so it can stay in your config.

## 4. Have your notebooks read with the laptop shut

The script notices a sync and starts a workflow in your notes repo, which downloads only the notebooks that changed and records each page. [Read Supernote notebooks](/docs/how-to/read-supernote-notebooks/#have-it-happen-when-you-sync) has the three steps.

What your AI writes there is committed in plain text, so keep that repo private.

## 5. Let the two hand off

With both set up, give your watch config one more line:

```yaml
alive: freehand/inbox
```

While your computer is on, `freehand watch` does the reading and the script leaves it alone. Ten minutes after the laptop sleeps or shuts, the script takes over. Nothing is read twice and nothing is missed. See [run the watcher in the background](/docs/how-to/run-the-watcher-in-the-background/).

## What stays the same

- **`paper.yml`** in each repo. Only `placed_by` changes.
- **The records** in `freehand/sent`. The script and the command write the same ones, so a round started on one side can be applied from the other.
- **The commands.** `freehand render`, `freehand marks scan` and the rest keep working on the synced folders.
- **The skills.** Your AI applies a proof and reads pages the same way. It reaches the files through the Drive connector when it isn't on your computer.

## Stepping back down

Change a repo's `placed_by` back to `local`, and put it back under `repos:` in your watch config. Remove a Doc's `freehand:` line to stop sending it. The script can stay installed with nothing to do.
