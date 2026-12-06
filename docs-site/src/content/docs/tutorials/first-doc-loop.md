---
title: A Google Doc on paper, there and back
description: Take a Google Doc round the whole loop from your own computer. Download it, send it as a proof, mark it by hand, and bring the marks back as edits. Nothing to install in Google. About 20 minutes.
sidebar:
  order: 3
---

In this tutorial you will take a Google Doc round the whole loop: send it to your device as a proof, mark it with your pen, see what came back, make the edits in the Doc, and send the next round. Every step runs on your own computer. There's nothing to install in your Google account, and you don't need git or a folder of markdown.

It builds on [Your first proof](/docs/tutorials/first-proof/). Do that one first: it installs the `freehand` command and writes your config.

## 1. Pick a Doc

Open a Google Doc you'd like to edit by hand. A page or two is plenty. If you'd rather not practise on a real one, make a new Doc called **Trip notes** and type a few lines:

```text
Trip notes

We leave on the 3rd and come back quietly on the 9th. Bring three keys.
```

Copy the Doc's link from the address bar. You'll need it in step 3.

## 2. Download it as markdown

In the Doc, choose **File**, **Download**, **Markdown (.md)**. Your browser saves `Trip notes.md` in your Downloads folder. Pictures in the Doc come with it, inside the file.

This is the one step the cloud would do for you. Everything after it is the same loop as any other file.

## 3. Send it as a proof

Send the file, with the Doc's link:

```sh
freehand send ~/Downloads/"Trip notes.md" --doc "<the Doc's link>"
```

```text
placed proofs/Trip notes - proof 1.pdf
Sent "Trip notes" as proof 1 (2 pages). It's on the device after its next sync.
```

`--doc` says where the words came from. Freehand doesn't fetch anything from Google with it. It writes the link into the proof's **record**, kept in your drive's `freehand/sent` folder beside the words exactly as they were printed. That's how the marks find their way back to the Doc later. The proof is named for the file, so it has the Doc's name.

You can delete the download now. Everything Freehand needs is in the record.

## 4. Mark it up

Sync your Supernote. Open `Document`, then `proofs`, then **Trip notes - proof 1**.

Strike out "quietly". Circle "three" and write "two" in the margin. Then go to the last page and **tick the Done box**, and sync again.

## 5. See what came back

```sh
freehand marks scan
```

```text
Trip notes - proof 1.pdf: 2 pages marked | last marked 2026-12-06 | proof 1 | Done page marked: ready to apply
```

`scan` looked through your device's folders for the PDFs Freehand sent that have marks on them. It found your proof and ink on its Done page, so it's **ready to apply**.

## 6. Bring the marks back to the Doc

Pick one of these. They end in the same place.

### By hand

Draw the marked pages:

```sh
freehand marks scan --out ~/proof-marks
```

Open the pictures in `~/proof-marks`. Each one is a page of the proof with your pen on it, in red. Make the edits in the Doc yourself, then close the round and delete the pictures:

```sh
freehand marks close "<your drive>/Supernote/Document/proofs/Trip notes - proof 1.pdf" --edits 2
rm -r ~/proof-marks
```

The pictures are of your handwriting, so they go as soon as you've read them.

### With your AI

This needs one AI agent that can do two things: **run commands on this computer**, to read your marks, and **edit your Google Docs**, to make the edits. Claude Code with the Google Docs connector turned on does both. A chat assistant that can edit Docs but can't run commands can't read your marks: use "By hand" above, or [have an agent that can set Freehand up](/docs/how-to/have-your-ai-set-it-up/).

Give the agent Freehand's skills, once:

```sh
freehand skills
```

That links them into Claude Code's skills folder. For another agent, add `--to <its skills folder>`. Then ask it:

> Apply my proof.

It reads each marked page as a picture, matches your marks to the words as they were printed, and makes the clear edits in the Doc. A comment or a question waits for your answer. Then it closes the round.

Either way, run `freehand marks scan` again. The line now ends `applied 2026-12-06`.

## 7. Send the next round

Download the Doc as markdown again. If the first download is still in your Downloads folder, your browser names the new one `Trip notes (1).md`, so send that file, and say the title so it's still the same proof:

```sh
freehand send ~/Downloads/"Trip notes (1).md" --doc "<the Doc's link>" --title "Trip notes"
```

If you deleted the first download, the new file is `Trip notes.md` again and the command from step 3 is the one to run.

```text
placed proofs/Trip notes - proof 2.pdf
Sent "Trip notes" as proof 2 (2 pages). It's on the device after its next sync.
```

It's a new file, `proof 2`, made from the Doc as it is now. Freehand counted the rounds of that title in `freehand/sent`. Round 1 stays where it is, with your marks beside it.


## What you've done

You took a Google Doc round the whole loop from your own computer: out as a proof, back as marks, in as edits, and out again. Nothing was installed in your Google account, and your handwriting was only ever drawn into a folder you deleted.

## Where to go next

- **Do the same with a file in git.** [A repo on paper, there and back](/docs/tutorials/first-repo-loop/) sends a draft from a repo, and your marks come back as a commit.
- **To read as well as edit,** send the Doc as a reading copy: add `--mode copy` to the same command. Your marks on a copy are notes, never edits.
- **Skip the download.** With the freehand script in your Google account, a Doc is sent from a line in its description or a panel beside it, laid out by Google's own export, with your laptop shut. That's the first [step up to the cloud](/docs/how-to/step-up-to-the-cloud/).
