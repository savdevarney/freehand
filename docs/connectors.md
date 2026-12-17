# What the tools can do (and when we last checked)

Freehand's skills lean on Google's connectors, Apps Script and an e-ink device that syncs a Drive folder. Each of them has limits that aren't in its documentation, and most were found by trying. This page is the one place they're written down, each with the date it was last tested, so the skills can say "see connectors.md" instead of repeating them, and so a limit that goes away is fixed in one place.

**When something here stops being true,** change this page and its date, then check the skills that link to it. A test that fails differently from what's written here is worth a line too.

## Google Docs connector

| It can | It can't | Tested |
|---|---|---|
| Read a Doc's text, structure, revision id and each image's tag (its alt title) | | 2026-11-29 |
| **Edit text in place**, aimed at a revision: the way to apply a proof's edits to a Doc | | 2026-11-29 |
| Apply a batch of requests to a Doc, such as `tools/md-to-docs.ts`'s output | | 2026-11-30 |
| Replace an image (`replaceImage`) in the same frame | use a private image: the new image must be at a public web address, which Docs fetches once. The frame keeps its size, and the new image is cropped to fill it. | 2026-11-29 |
| | **insert an image that displays.** Images Google creates server-side (inserted through the API, carried in by an import, or copied with the Doc) show as broken boxes in the person's editor, though Google's own PDF export has them. Use google-doc-images. | 2026-11-29 |
| | resize the images already in a Doc, so a Doc rendered through connectors has diagrams running off a narrower page. The freehand script's PDF export doesn't have this problem. | 2026-11-30 |

## Google Drive connector

| It can | It can't | Tested |
|---|---|---|
| Create a file of any type, converting to a Google format if asked | | 2026-11-29 |
| Export a Doc (`download_file_content`): `text/markdown` (images inline, shrunk to about 600px) or `application/zip` (HTML plus full-size images) | | 2026-12-01 |
| Change a file's name, folder, star, lock or description (`update_file`), **only on files it created** | change any other file's description ("The request's OAuth scopes do not allow updating this file"): ask the freehand script through its inbox | 2026-11-30 |
| | **rewrite a file's contents.** A fresh PDF is a new file, so to keep a reading copy's marks, swap the contents in place with google-doc-images' `update-file` | 2026-11-29 |
| Trash a file **it created** | trash anything else (the e-ink device's own `.mark` files, a PDF the script made as another account) | 2026-12-02 |

**Write as the account the scripts run as.** Every file you create is owned by the account you write through, and in My Drive only the owner can trash a file. Use the Drive connection signed in as the Google account that runs the freehand script and google-doc-images, so they can clean up your requests and uploads. Written as another account, the scripts answer "Access denied: DriveApp" when they try, and an older google-doc-images redoes the request every minute until you trash it. (Learned 2026-12-02, when a swap ran about 40 times.)

## Apps Script (the freehand script, google-doc-images)

| It can | It can't | Tested |
|---|---|---|
| Open a Doc that **started blank** (made in the browser, by `create-doc`, or by the script), shared or owned. Also a Doc made by **uploading markdown with conversion** (`create_file`, `contentMimeType` `text/markdown`): the script opened one and sent it as a proof, and google-doc-images placed an image in one (2026-12-03) | open a Doc born from a **.docx import**: `DocumentApp.openById` fails with "Unexpected error", even on a copy you own | 2026-12-03 |
| **Insert an image from a private Drive file that displays** (`insertInlineImage(index, blob)`, running as the person) | | 2026-11-29 |
| Export a Doc as a PDF with Google's own export, images sized to the page | | 2026-11-30 |
| Watch folders and answer an inbox within about a minute | run more often than once a minute (time-driven triggers) | 2026-12-02 |

**Inboxes.** Each script answers `.json` requests in its Drive inbox with `<name>.done.json`. Read the answer, then trash your request if it's still there. Send one at a time if the script's deployed copy might be older than the repo: the old google-doc-images handled one request a minute, newest first, and redid each until it was trashed. **Before asking someone to paste script code, name the Apps Script project:** pasting the image code into the freehand project once left two projects racing on the same inbox (2026-12-02).

## The e-ink device (Supernote)

| It does | Tested |
|---|---|
| Syncs a Google Drive folder both ways: PDFs in, notebooks and `.mark` files out | 2026-11-29 |
| Ties your marks on a PDF to the file's name, in a `<name>.pdf.mark` file beside it. Replacing or renaming the PDF orphans the marks, so a new proof round is always a new file | 2026-11-29 |
| Cuts long file names in the middle in its file list, so the round goes last: `<title> - proof <n>.pdf` | 2026-11-30 |
| Keeps a reading copy's marks when the PDF's contents are swapped in place, keeping its file id | per `skills/send/SKILL.md`; not re-tested |

## On a Mac

Google Drive for desktop puts Drive at `~/Library/CloudStorage/GoogleDrive-<account>/My Drive/`. Copying a file there uploads it, but only while the Drive app is running. It's the simplest way to place a PDF without a connector.
