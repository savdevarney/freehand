---
title: Why paper
description: Why Freehand puts a pen and an e-ink page in the middle of an AI workflow.
sidebar:
  order: 4
---

Freehand's tagline is **keep your pen in the loop**. It keeps handwriting inside your AI workflow: you read, think and edit by hand, and an AI reads it all, connects it to what you already know, and hands it back as edits, notes and drafts. This page is about why the pen.

## The page is where you think

Reading and editing on an e-ink device is a different activity from doing it in a window with other windows beside it. There's nothing else on the page to answer. A page made for a pen has room in the margin, roomier lines and a footer that says what it is, so marking it up is the natural thing to do. Freehand's usual page is 6 by 8 inches with a wide margin for notes, because that's what marking by hand wants. Other jobs want other pages (larger type to read an article, room under each heading of an agenda), and you [choose one](/docs/how-to/choose-a-page/) in a word or two.

## Your marks are the interface

Freehand asks you to learn no marks. You mark a proof the way you'd mark any page, and your AI reads what you meant from a picture of the page with your ink on it. A line through words usually means delete. A caret and some words means insert. A note addressed to the AI is an instruction. When it can't tell what you meant, it asks and doesn't guess.

That's why the loop is built around **returning** your marks. Reading them back exactly, against the words you saw, is what lets handwriting be an input and not a decoration.

## You decide when it's done

An AI that edits your work the moment it can is an AI you have to watch. So a proof ends with a **Done box** on its last page, and nothing is applied until you tick it. You can take as many sittings as you like. Clear edits (delete, insert, replace, move) are applied exactly as you made them. Comments, questions and anything unreadable wait for your yes.

## Your words stay yours

Handwriting holds things people don't say out loud, so Freehand treats it as private by default:

- Pictures of your pages exist only while something is reading them, and are deleted afterwards. The state Freehand keeps holds page ids and statuses, and nothing about what your pages say.
- A transcription is what the page says, in your words. An AI's reading of it goes in its reply, marked as the AI's.
- Everything runs in your own accounts and on your own computer. [Ask Agent](/docs/devices/supernote/set-up-ask-agent/) sends Claude only what you ask about, straight from your device to Anthropic's API with your own key.

## Why a proof is never replaced

An e-ink device ties your marks to a file's **name**. Replace or rename the PDF and the marks are orphaned. So every round of a proof is a new file, `proof 1`, `proof 2`, and the round goes last in the name because the device cuts long names in the middle. A reading copy is the opposite on purpose: it keeps one name and is rewritten in place, so your marks stay beside it as the source changes.

These aren't preferences. They follow from how the device works, and [what every piece keeps](/docs/explanation/the-six-seams/#what-every-piece-keeps) is the list the rest of Freehand depends on.
