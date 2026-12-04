---
name: google-doc-images
description: "Place, replace and tag images in a Google Doc so they display, by asking the user's google-doc-images Apps Script through its Drive inbox; and keep a Doc's images as editable sources in its assets folder. Use when a Google Doc needs an image inserted, updated or redrawn, or when a handwritten note asks to change one."
---

# google-doc-images

Images you insert into a Google Doc through the Docs or Drive API, or through a Google connector, show as broken boxes in the user's editor, and the API can't insert a private image at all. The user's **google-doc-images** Apps Script, running as them, does image work for you. Ask it through its inbox; never insert or replace images through the Docs API yourself. Words are different: edit text directly with your Docs connector. Starting a Doc from markdown: freehand-convert (`../convert/SKILL.md`). Why the API's images break, and the other tested limits: `../../docs/connectors.md`.

## Before you start

- **The inbox folder ID** comes from the user (their setup notes or memory). Without it, say so and stop; offer the setup in README.md.
- **A Doc must have started blank.** The script can't open a Doc that began as an import (an uploaded .docx or .html). If the Doc was imported, say so: the user can create a blank Doc and paste the content in.

## Ask the script

1. Upload any image you need with your Drive connector and note its file ID.
2. Create the request in the inbox: `create_file` with a title ending `.json` (for example `replace-image 2026-11-29T21-20.json`), the JSON as text, content type `application/json`, conversion off. Requests and answers are in README.md.
3. About a minute later, find `<title minus .json>.done.json` in the inbox and read it. If `ok` is false, tell the user the `error` in plain words. If your request is still there, trash it (the script can't when you wrote it as another account), and the upload too after an `update-file` whose `uploadTrashed` is false.

**Which account to write as.** Use the Drive connection signed in as the same Google account the script runs as (the account that owns the user's Docs). Files you create are owned by the account you write as, and in a My Drive folder only the owner can trash a file, so the script can then clean up after itself. If you only have a connection on another account, it still works: trash your own requests and uploads when you're done, one request at a time, because an older copy of the script redoes any request it finds until it's gone.

## A Doc's images live in its assets folder

A piece is a folder: the Doc, and `assets/` holding each image's source (`.svg`) and rendered `.png`, plus `assets.json` (the Doc's ID, and each image's name, order and the file IDs of its `.svg` and `.png`). Each image in the Doc is tagged with its name (alt title). Read the tags with your Docs connector (each image's embedded object has a `title`). For a Doc whose images have no tags yet (pasted by hand), ask for `tag-images` once, in document order.

## Change an image

1. Read `assets.json`; download the image's `.svg`.
2. Edit the SVG as asked (it's text). Keep its size and style unless asked otherwise.
3. Render a `.png` from it (any SVG renderer: resvg, a headless browser), at least 1500 px wide.
4. Upload both as new files, then ask `update-file` twice (the `.svg`, then the `.png`) so the asset files keep their IDs and history.
5. Ask `replace-image` with the image's name and the `.png` asset's file ID.
6. Images with no `.svg` source (photos, screenshots) can be swapped or cropped, not redrawn: say so instead of guessing.
