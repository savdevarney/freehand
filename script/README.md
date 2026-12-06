<picture><source media="(prefers-color-scheme: dark)" srcset="../brand/freehand-mark-dark.svg"><img src="../brand/freehand-mark.svg" alt="Freehand" width="48"></picture>

# The freehand script

The one thing everyone installs: an Apps Script in your Google account that runs as you.

- **Every five minutes** it looks for Google Docs tagged with a `freehand:` line in their Drive description, and sends the ones that need it: a proof once, a copy whenever the Doc has changed and you've stopped editing for half an hour. It writes back what it did into the same line.
- **Every minute** it watches your e-ink device's folders: when new pages or marks have synced and Drive has gone quiet for 3 minutes, it starts your GitHub workflow that reads them, once ([`watch.ts`](watch.ts)). Optional: it only watches once you've given it the settings below.
- **Every minute** it also places the PDFs a repo's "Send to paper" workflow rendered from markdown: it lists that repo's workflow artifacts named `paper-*`, downloads the oldest, writes each PDF into your e-ink device's folders (a reading copy over its old file, so your marks stay; a proof as a new file), records it in `freehand/sent/` and deletes the artifact ([`paper.ts`](paper.ts)). It pulls from every repo listed in `freehand/repos.json` in Drive, the `GITHUB_REPOS` property (comma-separated) and the watcher's `GITHUB_REPO`, each with its owner's token: `GITHUB_TOKEN_<OWNER>`, else `GITHUB_TOKEN` (fine-grained, Actions read and write on those repos). A repo that fails never holds back the others. Each repo says what goes where in its `paper.yml`; freehand-setup adds a repo in one ask ("Add a repo to Send to paper"), and an AI can drop `{"op": "paper"}` in the inbox to check every repo is reachable.
- **Every minute** it also does the requests an AI dropped into its inbox ("send this Doc now"), so an agent can get a proof onto your e-ink device in about a minute.
- **In every Doc,** a Freehand panel (a Google Workspace add-on you install for yourself): send the Doc as a proof or a reading copy, and see what was last sent.

To send a Doc, it makes a copy, lays the copy out for the e-ink device (6 × 8 in pages, a wide margin for notes, roomier lines, or whichever page its tag or your `settings.json` asks for; images scaled to fit, a footer naming the source, round and version, and a Done page on a proof), exports it with Google's own PDF export, files the PDF, a record and a text snapshot, and trashes the copy. Your Doc is never changed, apart from its description line.

## Install (copy and paste, about five minutes)

1. **Make the Drive folder** `freehand/` with a `settings.json` (freehand-setup writes it for you; the shape is in [freehand-send](../skills/send/SKILL.md), "Where things go").
2. **Make the script:** go to script.google.com, signed in as the account you keep scripts in, and create a project named `freehand`. If your e-ink device syncs to a different Google account, share two folders from that account with this one as an editor: the e-ink device's folder (for a Supernote, `Supernote` or its `Document` folder) and your `freehand` folder.
3. **Paste the code:** replace everything in `Code.gs` with [`dist/Code.js`](dist/Code.js).
4. **Paste the manifest:** Project Settings, tick "Show appsscript.json manifest file in editor", then replace `appsscript.json` with [`dist/appsscript.json`](dist/appsscript.json). It turns on the Drive and Docs services the script uses. Its time zone is UTC; to date what it sends in yours, add `"timeZone"` to `settings.json` (for example `"Europe/Paris"`).
5. **Point it at your folder:** Project Settings, Script properties, add `FREEHAND_FOLDER_ID` = the ID of your `freehand` folder (the last part of its address in Drive).
6. **Run `setup`** (pick it in the function list, then Run) and allow access when Google asks. It makes `freehand/inbox/` and installs the every-minute trigger. Run `status` any time to see the settings and every tagged Doc.

7. **Optional, the watcher:** first put the workflow it starts in your notes repo ([`../skills/read/supernote.example.yml`](../skills/read/supernote.example.yml)), then add these script properties too, then run `setup` again and `dispatchNow` (a run of the workflow should appear in GitHub Actions):
   - `GITHUB_TOKEN`: a fine-grained token for that one repository, with Actions read and write
   - `GITHUB_REPO`: `owner/name`
   - `FOLDER_IDS`: the e-ink device folders to watch, comma-separated (notebooks, books)
   - optional: `WORKFLOW` (default `supernote.yml`), `REF` (`main`), `QUIET_MINUTES` (`3`), `EXCLUDE` (notebooks never to watch, comma-separated; none by default)

   **Not using GitHub?** Set `TARGET` to `url` and `WATCH_URL` to any https address instead of the two GitHub settings: each batch of changes is POSTed there as `{"text": "...", "changed": ["Ideas.note", ...]}`, with `WATCH_TOKEN` as a bearer token and `WATCH_HEADERS` (a JSON object) if it needs them. **Watching from your computer instead?** `freehand watch` does the same from the folders Google Drive for desktop syncs, and with `--alive` the script leaves the reading to it while it's on ([`../docs/architecture.md`](../docs/architecture.md), "The watcher").

8. **The panel in Docs:** Deploy, Test deployments, choose **Google Workspace Add-on**, then **Install**. Open any Google Doc: Freehand is in the side panel on the right. The first time in a Doc, it asks to read that Doc.

Then tag a Doc: in Drive, open its Details and add the line `freehand: proof` to its description. Within five minutes (or run `scanNow`) the proof is in your e-ink device's proofs folder and the line says `freehand: proof 1 sent <date>`.

**Keeping it current:** paste a newer release's `freehand-Code.js` (and `freehand-appsscript.json` when it changed). Or install from a repo of yours with [`install.example.yml`](install.example.yml), or `npm run scripts:push` with [clasp](https://github.com/google/clasp) from a clone (the main [README](../README.md), "Keeping it current"). Your script properties, triggers and the panel's install stay.

## Good to know

- **Two Google accounts work** (the e-ink device syncing to one, the script living in another), as long as the script's account can edit the e-ink device's folder and the `freehand` folder. Files it makes belong to the script's account; the e-ink device still sees them, because they're in its folder. An AI connected to the other account can't trash them, though (Drive only lets an owner trash a file in My Drive), so clearing finished proofs is the script's job.
- **Docs that began as an imported .docx** can't be opened by Apps Script. The tag line says so; make a blank Doc and paste the content in. A Doc uploaded from markdown opens fine (tested 2026-12-03).
- **Images are found again by their tag** (alt title), which google-doc-images sets. Untagged images are numbered by position.
- **Quotas:** scheduled scripts get about 90 minutes a day on a personal Google account, 6 hours on Google Workspace. Checking every minute takes a few seconds a time; each Doc sent takes ten to thirty.
- **Copies are rewritten in place** (same Drive file), which should keep your marks on the e-ink device. Not yet tested on a Supernote.
- **Sending the same words twice changes nothing.** A copy from a repo that is word for word what was last sent is left as it is, and the same words never make a second proof. The script knows by the fingerprint filed with each record in `freehand/sent`.

## Working on it

The source is TypeScript: [`main.ts`](main.ts) (sending Docs, and the inbox), [`watch.ts`](watch.ts) (the watcher), [`panel.ts`](panel.ts) (the panel in Docs) and [`paper.ts`](paper.ts) (placing what Send to paper rendered), plus the rules they share with the `freehand` command in [`../src/core.ts`](../src/core.ts), [`../src/place.ts`](../src/place.ts) and [`../src/watch.ts`](../src/watch.ts). The script and the command run the same rules, so they can't come apart. `npm run build` bundles both into `dist/Code.js`; `npm run check` type-checks against Google's Apps Script types, fails if `dist/` is stale, and runs the tests, which run the built file against a fake Google Drive ([`main.test.ts`](main.test.ts)).
