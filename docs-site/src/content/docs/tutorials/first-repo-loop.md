---
title: A repo on paper, there and back
description: Keep a draft in a git repo, send it as a proof from your laptop, mark it by hand, and bring the marks back as edits. Nothing runs in the cloud. About 30 minutes.
sidebar:
  order: 4
---

In this tutorial you will keep a draft in a git repo and take it round the whole loop: send it to your device as a proof, mark it with your pen, see what came back, turn the marks into edits, and send the next round. Every step runs on your own computer. There's no Apps Script, no GitHub and no token.

It builds on [Your first proof](/docs/tutorials/first-proof/). Do that one first: it installs the `freehand` command and writes your config. If your words live in Google Docs and not in files, [a Google Doc on paper, there and back](/docs/tutorials/first-doc-loop/) is the same loop for a Doc.

## 1. Make a repo with a draft in it

```sh
mkdir ~/paper-demo && cd ~/paper-demo
git init
```

Make a file called `plan.md`:

```markdown
# The plan

We will ship the thing quietly, and then tell everyone about it.

## Risks

Three keys is one too many.
```

## 2. Say what goes to paper

A repo's `paper.yml` lists the files that go to your device. Make one beside `plan.md`:

```yaml
proofs:
  - plan.md
edits: main
```

- **`proofs`** is a list of rounds waiting to go out. Each file on it is sent once, as one round, and Freehand takes it off the list when that round has gone. To send another round later, you add the file again.
- **`edits: main`** says the edits from your marks are committed straight to the repo. The other choice, `pull-request`, is for a repo on GitHub.

Nothing here says who does the sending. Today that's you, with one command.

Commit both files:

```sh
git add plan.md paper.yml
git commit -m "The plan, and what goes to paper"
```

## 3. See what would go

In the repo, `freehand send` with nothing named means "what this repo's `paper.yml` has due". Add `--plan` to see it first:

```sh
freehand send --plan
```

```text
Due: 0 copies and 1 proof.
- proof: plan.md → proofs/paper-demo The plan - proof 1.pdf
```

`--plan` never sends anything. It lists one proof, named for the repo and the file's heading.

## 4. Send it

```sh
freehand send
```

```text
Sending 0 copies and 1 proof to paper.
- proof: plan.md → proofs/paper-demo The plan - proof 1.pdf
proof plan.md → proofs/paper-demo The plan - proof 1.pdf (2 pages, local-89836c2-1)
placed proofs/paper-demo The plan - proof 1.pdf
```

The PDF is in your device's proofs folder. Freehand keeps its note of what it has sent in the repo itself, so two files changed:

- `paper.yml` now says `proofs: []`. Freehand took `plan.md` off the list, because that round has gone.
- `freehand/paper.json` is new. It says what was sent, and which round each title is on.

Because the note is in the repo, it travels with it: another checkout, or a workflow on GitHub, knows what has already gone. When you send from your computer, committing the two files is yours to do. (A workflow that sends commits them itself.)

Commit them:

```sh
git add paper.yml freehand/paper.json
git commit -m "Sent the plan to paper, round 1"
```

Freehand also kept a **record** of the send in your drive's `freehand/sent` folder: which file, which commit, and the words exactly as they were printed. That's how a mark finds its way back to the right words later, even if `plan.md` has changed in between.

## 5. Mark it up

Sync your Supernote. Open `Document`, then `proofs`, then **paper-demo The plan - proof 1**.

Strike out "quietly". Circle "Three" and write "Two" in the margin. Then go to the last page and **tick the Done box**, and sync again.

## 6. See what came back

```sh
freehand marks scan
```

```text
paper-demo The plan - proof 1.pdf: 2 pages marked | last marked 2026-12-06 | proof 1 | Done page marked: ready to apply
```

`scan` looked through your device's folders for the PDFs Freehand sent that have marks on them. It found your proof, saw ink on its Done page, and found no sign that the round was applied, so it's **ready to apply**. It also prints the same thing as JSON, with the commit the proof was made from. It drew nothing, and wrote nothing.

## 7. Bring the marks back as edits

Pick one of these. They end in the same place.

### With your AI

Give your AI agent Freehand's skills, once:

```sh
freehand skills
```

That links them into Claude Code's skills folder. For another agent, add `--to <its skills folder>`. Then, in `~/paper-demo`, ask it:

> Apply my proof.

It reads each marked page as a picture, matches your marks to the words as they were printed, and makes the clear edits to `plan.md` in a commit. A comment or a question waits for your answer. Then it closes the round. Look at what it did:

```sh
git log -1 -p
```

### By hand

Draw the marked pages:

```sh
freehand marks scan --out ~/proof-marks
```

Open the pictures in `~/proof-marks`. Each one is a page of the proof with your pen on it, in red. Make the edits in `plan.md` yourself, commit them, and close the round:

```sh
git commit -am "Edits from the proof, round 1"
freehand marks close "<your drive>/Supernote/Document/proofs/paper-demo The plan - proof 1.pdf" --edits 2
rm -r ~/proof-marks
```

The pictures are of your handwriting, so they go as soon as you've read them.

Either way, run `freehand marks scan` again. The line now ends `applied 2026-12-06`.

## 8. Send the next round

Put the file back on the queue in `paper.yml`:

```yaml
proofs:
  - plan.md
```

Commit, and send again:

```sh
git commit -am "Round 2 of the plan"
freehand send
```

```text
placed proofs/paper-demo The plan - proof 2.pdf
```

It's a new file, `proof 2`, made from the words as they are now. Round 1 stays where it is, with your marks beside it.

## What you've done

You took a draft round the whole loop on your own computer: out as a proof, back as marks, in as edits, and out again. The repo holds the words and what was sent, your drive carries the PDFs, and your handwriting was only ever drawn into a folder you deleted.

## Where to go next

- **Read your handwritten notebooks.** The loop's other half: [your first notebook pages](/docs/tutorials/first-notebook-pages/).
- **Stop sending by hand.** `freehand watch` sends whenever a commit lands: [keep a repo's docs on paper](/docs/how-to/keep-a-repo-on-paper/).
- **Look back over your marks.** By day, or since you last looked: [review your marks](/docs/how-to/review-your-marks/).
- **Keep going with the laptop shut.** When you want that, or Google Docs, [step up to the cloud](/docs/how-to/step-up-to-the-cloud/).
