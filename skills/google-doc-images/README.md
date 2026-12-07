<picture><source media="(prefers-color-scheme: dark)" srcset="../../brand/freehand-mark-dark.svg"><img src="../../brand/freehand-mark.svg" alt="Freehand" width="48"></picture>

# google-doc-images

Place, replace and tag images in Google Docs, as you.

**This is glue, not part of Freehand's method.** Two gaps in Google's APIs make it necessary:

1. **Images inserted through the API show as broken boxes** in the Docs editor (Google's own PDF export still has them). This happened for every image created through the Docs or Drive API and through an AI's Google connectors: an imported file, a copied Doc, an image inserted from a URL, even a public one. Images you paste, or that Apps Script places running as you, display normally.
2. **The API can't insert a private image.** It takes only a web address that Google can fetch without your credentials.

So this small Apps Script, running as you, does the image work an AI asks for. If Google fixes these gaps, it can shrink or go away. It works on its own, with or without the rest of Freehand.

## How it works

The AI drops a JSON request into a Drive folder, **the inbox**. Every minute the script does each waiting request as you and writes the answer beside it as `<name>.done.json`. A request that already has an answer is never done twice. In a My Drive folder only a file's owner can trash it, so **have your AI's Drive connector sign in as the same Google account the script runs as**: then the script trashes each request once it's answered and each upload once it's copied. If the AI writes as another account, it has to trash its own requests and uploads after reading the answers. The script trashes its answers after a day. There's no web address and no secret: only accounts you've shared the inbox with can write into it.

| Op | Request | Answer |
|---|---|---|
| Create a blank Doc | `{"op":"create-doc","title":"freehand","folderId":"<folder>","shareWith":"<the AI's Google account>"}` | `docId`, `url` |
| Place images | `{"op":"place-images","docId":"<doc>","images":{"four-steps":"<Drive file id>"},"descriptions":{"four-steps":"<alt text>"}}` (descriptions optional) | `placed`, `missing` |
| Replace an image | `{"op":"replace-image","docId":"<doc>","name":"four-steps","fileId":"<Drive file id>","description":"<alt text>"}` (or `"index":0`; without a description the old alt text is kept) | `replaced` |
| Tag images | `{"op":"tag-images","docId":"<doc>","names":["four-steps","page-to-piece"]}` | `images`, `tagged` |
| Update an asset | `{"op":"update-file","fileId":"<asset file>","fromFileId":"<new upload>"}` | `updated`, `uploadTrashed` |

Every answer has `ok` (true or false), and `error` when it failed.

## Set it up (once, about 5 minutes)

1. **The inbox:** create a Drive folder (for example "google-doc-images inbox") and share it, as Editor, with the Google account your AI's Drive connector uses.
2. **The script:** at script.google.com, signed in as the account that owns your Docs, create a project named **google-doc-images**. Replace `Code.gs` with [apps-script/Code.gs](apps-script/Code.gs). In Project Settings, Script properties, add `INBOX_FOLDER_ID` = your inbox folder's ID (the long part of its web address). In Project Settings, tick "Show appsscript.json manifest file in editor" and replace it with [apps-script/appsscript.json](apps-script/appsscript.json).
3. **Start it:** choose `setup` in the function menu and click Run. Allow access to Docs and Drive. It installs a check every minute.
4. **Tell your AI** the inbox folder's ID; the [skill](SKILL.md) says how to use it.

To stop it, delete the trigger (Triggers, in the left bar) or the project.

## Keeping it current with the repo

Apps Script lives in Google, not in your repo, so the script can drift from this folder. Three ways to keep them in step, simplest first:

1. **Copy and paste.** The whole script is one file, `apps-script/Code.gs`, on purpose: paste it over the project's `Code.gs` and save. `setup` never needs running again.
2. **clasp, Google's command-line tool for Apps Script.** Once: turn on the Apps Script API at script.google.com/home/usersettings, run `npx @google/clasp@3.4.1 login`, and either `npx @google/clasp@3.4.1 clone <script id>` into `apps-script/` (an existing project) or `npx @google/clasp@3.4.1 create --type standalone --title google-doc-images --rootDir apps-script` (a new one). After that, `npx @google/clasp@3.4.1 push` from this folder updates the project. The project's ID lives in `apps-script/.clasp.json`; that file is yours, not the repo's.
3. **From a repo of yours.** [`script/install.example.yml`](../../script/install.example.yml) installs a Freehand release with clasp: add `GOOGLE_DOC_IMAGES_SCRIPT_ID` (the project's ID, from Project Settings, which is also its Drive file ID) beside its other secrets and this script is pushed too. Its `CLASPRC_JSON` login can edit your Apps Script projects and Drive, so keep it to a private repo only you control.

## Tested (2026-11-29)

On a real post: tagging five images answered in 11 seconds; replacing one by its tag answered in under a minute; the image displays in the editor.
