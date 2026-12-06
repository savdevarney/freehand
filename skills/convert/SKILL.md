---
name: freehand-convert
description: "The one way that works for each conversion Freehand needs, given what Google's connectors and Apps Script can and can't do: markdown to a Google Doc (with its images), a Google Doc to markdown, a .docx to a Doc, a diagram into a Doc, and anything to paper (a PDF on the e-ink device). Use before turning a file from one format into another, when someone says 'put this in a Google Doc', 'turn this Doc into markdown', 'move this to Docs', 'send this to paper', or when a conversion came out with broken images or a Doc the script can't open."
---

# freehand-convert

Most ways of converting between markdown, Google Docs and PDFs *look* like they work and then fail later: images show as broken boxes, the freehand script can't open the Doc, a reading copy loses its marks. This skill gives the one route for each conversion that has been tested end to end, and what not to try. The reasons are in `../../docs/connectors.md`. Read it when a route fails or a tool might have changed.

**Paper** means the e-ink device, as in `paper.yml`: *to paper* is a PDF made for a pen, and *from paper* is the pages and marks that come back. Conversions to paper all end in freehand-send. The others are **between sources**: moving words from one place you edit to another.

## To paper

Every route ends with a PDF in the e-ink device's folder and a record in `sent/`. That's freehand-send's job (`../send/SKILL.md`). This table only says which route to use.

| From | Route | Don't |
|---|---|---|
| A Google Doc | the **freehand script** (its inbox, the panel or the Doc's tag) makes the PDF with Google's own export | render it yourself from an export: the connector can't resize images already in the Doc, so diagrams run off the page. Do this only when no script is installed, and say so |
| Markdown | `freehand send` (or `freehand render`, step by step) | print it from a browser: you lose the footer, the round, the Done page and the record |
| A web article | `freehand send <url>`, or `freehand clip`, check it, then `freehand render --mode copy` | get past a paywall or bot check; use the person's own signed-in browser |
| A PDF you already have (a paper, a manual) | place it as is in a reading-copy folder, and write a record with `source.kind` `file` or `web` | render it again: its layout is already made for reading |
| A .docx | first to markdown or a Doc (below), then one of the routes above | |

## Between sources

### Markdown to a Google Doc

Use this when the words should move to a Doc for writing and editing, such as a piece that will be proofed from Docs from now on.

1. **Upload it as a Doc:** create the file with the Drive connector, signed in as the account the freehand script runs as, with the markdown as `textContent`, `contentMimeType` `text/markdown`, and conversion left on. Headings, bold, italic, code, links, both kinds of list and quotes come through, and the script can open the result. Before uploading, replace each image line with `{{image:<name>}}` on its own line: an uploaded image would show as a broken box, and a relative path doesn't upload at all.
2. **Images:** upload each PNG (and its `.svg` source if it has one) to the Doc's `assets/` folder with the Drive connector. Then ask google-doc-images for `place-images`, with each name, file id and alt text. Write `assets.json` (see `../google-doc-images/SKILL.md`).
3. **Look at it:** read the Doc back with the Docs connector to check headings, links and image tags. Ask the person to open it once: images that show in an export but not in their editor mean step 2 was skipped.
4. **Say where the words live now.** Leave a line in the source file (or its record) naming the Doc and its id, and that edits happen in the Doc from now on. Two sources of truth drift.

Tested 2026-12-03: a Doc uploaded from markdown kept its formatting, the freehand script sent it as a proof, and `place-images` swapped its `{{image:<name>}}` line for the image, with its alt text, in under a minute. If a step fails, fall back to the older route: a blank Doc from `create-doc`, filled with `node tools/md-to-docs.ts <file.md>` (its requests applied in one batch with the Docs connector), then `place-images`. That route made a long post that was then proofed three times (2026-11-30).

### A Google Doc to markdown

Use this to bring a Doc's words into a repo, or to publish it as a page.

1. **Export twice** with the Drive connector (`download_file_content`), using the account that owns the Doc: `text/markdown` for the words, and `application/zip` for the images. The markdown carries each image inline as base64, shrunk to about 600px. The zip has them at full size. Save both to files and never read the markdown whole, because the inline images make it huge.
2. **Swap the images:** replace each inline image with a file from the zip, matched by the image's title in the Doc (alt text, Advanced) or by order. Name each file after its title when the title is lowercase-with-dashes.
3. **Clean up:** headings may need shifting, the bold Docs puts around an image on its own line can go, and two spaces at the end of a line are a line break; leave them.
4. **Check** for editor's notes left in the Doc ("draft by", "TODO", "proof 2") before the markdown goes anywhere public.

Google's export is the converter. Only the image swap in step 2 is extra work, and when the images don't matter, the markdown export alone is enough.

### A .docx to a Google Doc

Don't upload it with conversion. The Doc it makes can't be opened by Apps Script, and its images show broken (tested 2026-11-29). Instead, pick one:
- **The person pastes:** they open the .docx (or an HTML version) on their computer, copy everything and paste it into a blank Doc. Images pasted in the browser display. This is tested, and it's the simplest route.
- **Through markdown:** `pandoc in.docx -t gfm --extract-media=<dir> -o out.md`, then "Markdown to a Google Doc" above. This is untested end to end, so check the images.

### A diagram into a Google Doc

1. Keep the diagram's **source** (an SVG, or a script that draws one) in the Doc's `assets/` folder or in git. Never redraw from the PNG.
2. Render a PNG at least **1500px wide**. Docs keeps the inserted size, and a PDF or a web page made from the Doc is only as sharp as that.
3. Place or replace it with google-doc-images (`place-images`, `replace-image`), with its name as the tag and alt text that says in sentences everything the diagram shows.
4. A note beside a diagram on a proof is an edit to the diagram: change the source, render it, `update-file` the assets, and `replace-image`.

## When a route fails

- **Broken image boxes in the Doc:** the image was created server-side. Place it again with google-doc-images.
- **"Unexpected error" from the script on one Doc:** the Doc was probably imported from a .docx. Make a new Doc (upload the words as markdown, or paste them into a blank one), and place the images again.
- **"The request's OAuth scopes do not allow updating this file":** the Drive connector only changes files it created. Ask the freehand script through its inbox instead.
- **Anything else:** check `../../docs/connectors.md`. If you learn something new, add it there with today's date.
