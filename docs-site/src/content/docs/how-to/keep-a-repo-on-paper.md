---
title: Keep a repo's docs on paper
description: Send a git repo's markdown to your e-ink device whenever it changes, from your laptop or from GitHub Actions.
sidebar:
  order: 4
---

A repo's `paper.yml` says which of its markdown files go to your device. Reading copies stay current as the files change, and proofs go out one round at a time. Something has to do the sending whenever the repo changes, and you pick who:

- **You, when you ask:** `freehand send` in the repo sends what's due, right now. This always works.
- **Your laptop, by itself:** `freehand watch` sees a new commit and sends. No GitHub setup, but it only runs while the computer is on.
- **GitHub Actions:** a workflow renders on every push and the freehand script places the PDFs in Drive within a minute. It works with every computer off.

`paper.yml` says what goes to paper, and nothing about who sends it. You choose a sender by setting it up: the watcher sends the repos in its config, and the workflow sends the repo it's added to. If a repo has both, the watcher leaves it to the workflow. If this is your first repo, [a repo on paper, there and back](/docs/tutorials/first-repo-loop/) takes one draft the whole way round from your laptop. If your laptop already sends and you want it to carry on with the lid shut, see [step up to the cloud](/docs/how-to/step-up-to-the-cloud/).

:::tip[For your AI]
The `freehand-send` skill is this guide written for an agent, with `freehand-setup` for adding a repo. `freehand skills` gives it to yours: see [skills](/docs/reference/skills/).
:::

## 1. Write the `paper.yml`

Put this at the repo's root. Every part is optional:

```yaml
copies:                    # kept current on the device; marks become notes
  - docs/                  # a folder: every markdown file under it. A glob works too: docs/guides/*.md
folder: study/my-repo      # where this repo's copies go, under the device's documents folder
proofs:                    # one round each, and the line is removed once it's sent
  - docs/plan.md
edits: pull-request        # how a proof's edits come back: pull-request, or main
```

The whole format is in the [paper.yml reference](/docs/reference/paper-yml/).

## 2. See what would go

From the repo's root:

```sh
freehand send --plan
```

In a repo, `freehand send` with nothing named means "what this repo's `paper.yml` has due". `--plan` lists it and sends nothing: the copies whose words, pictures or renderer changed since they were last sent, and the proofs waiting in the queue.

## 3a. Send from your laptop

Name the repo in your watch config, `~/.freehand/config.yml`:

```yaml
repos: [~/notes]
```

(`freehand init --repo ~/notes` writes that for you.) Then send now and keep sending:

```sh
freehand send      # send what's due, right now
freehand watch     # then send whenever a new commit lands
```

`freehand send` here is `freehand paper` with your drive filled in. `freehand paper --place "<your drive>"` is the same thing spelled out, and `freehand paper` is what the workflow below runs.

To keep it running without a terminal, see [run the watcher in the background](/docs/how-to/run-the-watcher-in-the-background/).

Sending from your computer changes two files in the repo, and leaves committing them to you: `freehand/paper.json` (what was sent, so a copy goes again only when it changed) and `paper.yml` (a proof's line comes off once its round is out). [What a send leaves behind](/docs/reference/paper-yml/#what-a-send-leaves-behind) says more.

## 3b. Send from GitHub Actions

1. **Add the workflow.** In a checkout of the repo:

   ```sh
   freehand add-repo .
   ```

   It writes a `paper.yml` if there isn't one, and the workflow `.github/workflows/send-to-paper.yml`, which calls Freehand's shared workflow. It commits nothing: commit it the way the repo likes. An existing `paper.yml` is never changed.
2. **Give the script access.** In the freehand script's **Project Settings, Script properties**, add `GITHUB_REPO` (`owner/name`) and `GITHUB_TOKEN`, a fine-grained token for that one repo with Actions read and write. The script uses it to list and download what the workflow rendered, and to delete the artifact once it's placed.
3. **Push.** On each push to `main` that touches `paper.yml` or a markdown file, the workflow renders what's due, and the script puts the PDFs on your device within a minute. Then the workflow commits what it sent, so you don't have to: `freehand/paper.json`, and `paper.yml` with the sent proofs off the queue. That commit needs the workflow to be allowed to push to the branch. If the branch is protected and it can't, the run fails and says so, and nothing is sent twice: the placer leaves a copy or a proof it has already had.

Optional repo settings: the variable `FREEHAND_TIME_ZONE` (your time zone, for the date on the pages) and, while Freehand or your fork is private, the secret `FREEHAND_TOKEN`.

## Move a repo between the two

- **To GitHub Actions:** add the workflow (3b). The watcher sees it and leaves the repo alone from then on, so the repo can stay in your config.
- **Back to your laptop:** delete `.github/workflows/send-to-paper.yml` from the repo, and make sure the repo is under `repos:` in your config.

An older `paper.yml` may say `placed_by: local` or `placed_by: workflow`. That key is going away. `local` is still read for now, and tells the workflow to leave the repo to a computer. Delete the line once you've chosen as above.

## A repo whose pages should look their own way

A repo can name its own renderer for copies, proofs or both. Freehand still names, places and records the PDF. See `renderers:` in the [paper.yml reference](/docs/reference/paper-yml/#renderers).
