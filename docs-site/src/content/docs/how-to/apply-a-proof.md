---
title: Apply a proof's marks
description: Have your AI turn the marks on a finished proof into edits, and keep what needs your yes for you.
sidebar:
  order: 5
---

When you tick the **Done** box on a proof's last page and sync, your AI can apply what you wrote: clear edits go into the source, and comments and questions wait for your yes. This is the job of the `freehand-apply` skill.

:::tip[For your AI]
The `freehand-apply` skill is this guide written for an agent. `freehand skills` gives it to yours: see [skills](/docs/reference/skills/).
:::

## Before you start

- Your AI agent has Freehand's skills. `freehand skills` links them into Claude Code (`~/.claude/skills`). For another agent, run `freehand skills --to <its skills folder>`.
- You have a proof on your device that you've marked, with the Done box ticked, and synced.
- For a proof of a Google Doc, your AI can edit your Docs (a Google Docs connector).

## Apply it

Ask your AI:

> I finished marking my proof. Apply it.

Or just "apply my proof". If `freehand watch` has a `marks:` folder in its config, it can start your AI itself when new marks arrive: set `on.marks.then` in the [watch config](/docs/reference/config/).

Here's what the skill does:

1. **Finds the proofs that are ready** with `freehand marks scan`: the ones with ink on the Done page and no `.applied.json` beside their record in `freehand/sent/`.
2. **Reads the marks** with `freehand marks`, which draws each marked page with your ink over the PDF's own page.
3. **Applies a proof only when it's done.** The Done page must be among the marked pages and its picture must show the box ticked. Otherwise it leaves the proof alone and says nothing.
4. **Matches each mark to the words you saw,** using the proof's snapshot (the words exactly as printed), never the source as it is now.
5. **Applies the clear edits** (delete, insert, replace, move) and holds the rest. A comment, a question or a mark it can't read waits for you.
6. **Writes the result where the words live:**
   - a **Google Doc** is edited in place;
   - a **file in a git repo** gets a branch, a commit and a pull request listing each edit and each waiting line. The merge is yours;
   - a **plain file** is edited in place.
7. **Closes the round** with `<record name>.applied.json` beside the record, then tells you in a line: "Proof applied: 12 edits, 2 waiting. Send the next round?"

## What your marks can be

There's no set of marks to learn. A line through words usually means delete, a caret with words means insert, circled words with an arrow means replace, and a margin note is a comment in your words. A note addressed to the AI (`#agent …`, or "AI: …") is an instruction. The AI reads what you meant from the picture and asks when it can't tell. The usual meanings are in [marks.md](https://github.com/savdevarney/freehand/blob/main/skills/apply/marks.md).

## Reading a copy's marks

Marks on a reading copy are always notes, never edits. Ask your AI "read my marks on `<copy>`": it gives you the passages you underlined or highlighted and your margin notes, in your words, and puts them where you keep notes. [Turn a reading copy's marks into notes](/docs/how-to/turn-a-copys-marks-into-notes/) has the rest.

## Without an AI

`freehand marks scan --out <folder>` draws the marked pages for you to read. Make the edits yourself, then close the round with `freehand marks close`, so the proof stops showing as ready. [A repo on paper, there and back](/docs/tutorials/first-repo-loop/#by-hand) walks through it, and [review your marks](/docs/how-to/review-your-marks/) has the rest.
