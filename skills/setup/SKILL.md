---
name: freehand-setup
description: "Set Freehand up for someone, or check an install: ask a few questions, find or make the Drive folders, write and check freehand/settings.json, give the AI the skills, and hand the person a short, timed list of the steps only they can do (installing the Apps Script, the Docs panel, the optional watcher). Also adds Send to paper to git repos in one ask. Use when someone says 'set up Freehand', 'install Freehand', 'connect my Supernote', 'add <repo> to paper', 'send <repo>'s docs to my Supernote', or when another Freehand skill finds no settings."
---

# freehand-setup

Start on the person's own computer: the whole loop runs there, in about ten minutes, with nothing installed in Google. The rest of this skill is the step up from that, for a Google Doc sent without a download and for everything that should carry on with the laptop shut. Offer the step up; don't assume it.

## Before anything

Check these first, and say what you found. Don't assume any of them.

1. **Can you run commands on this person's computer?** Setting Freehand up, and bringing marks back, are commands on their computer. If you can't run them (a chat with no shell, a browser tab, a phone), say so and stop there: tell them they need an assistant that can run commands on their computer (https://freehand.sh/docs/how-to/have-your-ai-set-it-up/ says which), or offer to walk them through typing the commands themselves from https://freehand.sh/docs/tutorials/first-proof/. Don't start a route you can't finish.
2. **Node:** `node --version` must print 22.18 or later. If it's missing or older, ask the person to install the LTS from https://nodejs.org. Don't install a runtime on their computer without asking.
3. **The drive:** `ls ~/Library/CloudStorage` should show a `GoogleDrive-<account>` folder, with `My Drive/Supernote` inside it. No such folder: ask them to install Google Drive for desktop and sign in. No `Supernote` inside: ask them to turn on Google Drive sync on the device and sync once. Freehand is used on a Mac; anywhere else, give `freehand init --drive <path>` and say it hasn't been tried there.
4. **What is theirs alone:** signing in anywhere, passwords and one-time codes, Google's access screen, an API key. Never do these for them, and never ask them to paste a password or a key into the chat. Say what to click, and wait.
5. **Ask first** before `freehand watch --install` (it starts a job that runs in the background) and before the step up below (it installs a script in their Google account).

**Which route for whom.** Someone who writes mostly in Google Docs starts local too: a Doc downloaded as markdown is sent with `freehand send <file.md> --doc <the Doc's link>`, and nothing is installed in Google. Offer the step up later, for sending from inside the Doc and with the laptop shut. Someone who writes in markdown and git starts local with `--repo` for each repo to keep on paper.

## Start local

On their computer, with the e-ink device's drive synced to disk (Google Drive for desktop, say):

```sh
npm install -g @savdevarney/freehand     # Node 22.18+
freehand init                            # or: freehand init --drive "<the drive on disk>" [--repo <path>]...
freehand skills                          # links these skills into ~/.claude/skills; --to <folder> for another agent
```

`init` finds the drive (with several Google accounts, the one the device syncs to), writes `~/.freehand/config.yml` and, if the drive has none, a `freehand/settings.json` of folder paths, gets Chromium (the browser Freehand prints with, about 100 MB, once), and sends a test page. If it stops partway, put right what it said and run `freehand init --force`. Ask them to sync and look for the test page in `Document/study`. Then prove the way back: `freehand marks scan` lists what they've marked, and `freehand pages status` what's waiting in their notebooks, once `freehand pages scan` has read them.

From here `freehand send` takes a markdown file, a web address, a Google Doc they downloaded as markdown, or (run in a repo) what its `paper.yml` has due (freehand-send). They can apply a proof (freehand-apply) and read notebook pages (freehand-read). `freehand watch --install` keeps it going in the background while the computer is on.

**A reMarkable instead of a Supernote** (written from the open projects' code, and untested on a tablet: say so, and go one step at a time). It has no synced drive, so skip the Google Drive check. They need reMarkable's desktop app installed, signed in and synced, then `freehand init --device remarkable`: it finds the app's folder (`--desktop <folder>` names it), writes the config and settings, and prints the next step. To send, either they pair with `freehand remarkable pair` (the one-time code from https://my.remarkable.com/device/desktop/connect is theirs alone: they type it in their own terminal, and you never ask for it or for the token), or they plug the tablet in with Settings, Storage, USB web interface switched on. `freehand remarkable status` shows what Freehand reaches and changes nothing: run it first, and again when something doesn't arrive. Send one PDF with `freehand send <file.md>` before anything else. `freehand marks scan` and `freehand pages scan` then read the desktop app's folder, never writing to it. The script and its Drive steps below are Supernote-only.

## The step up: the script in their Google account

This part needs one settings file in the person's Google Drive with each folder's ID, an Apps Script in their Google account, and the skills in their AI. You can do most of it. The script install needs them, in the browser, for about ten minutes. Do your part first, so their part is a short list.

What each piece is: the repo's `README.md`. What the connectors can and can't do: `../../docs/connectors.md`.

## 1. Ask (one message, a few questions)

Ask only what you can't find yourself, and offer the usual answer for each:

1. **Which e-ink device?** A Supernote; a reMarkable (early, and untested on a tablet: see below); or another e-ink device that syncs a Google Drive folder, for sending only. Reading pages and marks back works on a Supernote, and on a reMarkable through its desktop app.
2. **Which Google account does the e-ink device sync to?** The script runs most simply in that same account. If they keep scripts in another account, the e-ink device's account must share its device folder and the `freehand` folder with it as an editor.
3. **What do they want first?** Any of: send Google Docs to paper; send markdown or web articles; apply marks on proofs; read notebook pages. Sending a Doc from inside the Doc (the panel, or a tag) needs the script; a Doc downloaded as markdown, markdown files and articles need only the command. Reading needs only the command.
4. **Where should reading copies go by default?** For example `Supernote/Document/study`. And their time zone, if you can't tell (it dates every proof and record).
5. **If they want pages read: where do their notes live** (a notes repo, a folder of markdown, Obsidian), and may a small state folder go there (page ids and statuses only, nothing the pages say)?

Your Drive connector must be signed in as the account the script will run as. If it isn't, say so now: files you create would belong to another account, and the script couldn't clean them up.

## 2. Folders

Find each folder with the Drive connector (`search_files` by name and parent), or make it (`create_file`, `application/vnd.google-apps.folder`, with `parentId`). Note each folder's id.

| Folder | Usually | Needed for |
|---|---|---|
| The e-ink device's documents folder | `Supernote/Document` | everything sent to paper |
| `proofs` inside it | `Supernote/Document/proofs` | proofs |
| A reading-copies folder inside it | `Supernote/Document/study` | copies |
| `freehand` in My Drive, with `sent` inside it | `freehand/`, `freehand/sent/` | settings, records, the script's inbox |
| The notebooks folder | `Supernote/Note` | reading pages |

The e-ink device makes its own folders the first time it syncs. If `Supernote/` isn't in Drive yet, ask the person to turn on Google Drive sync on the e-ink device and sync once. Then look again, rather than making a `Supernote` folder yourself.

## 3. Write the settings

Write `settings.json` locally first, then check it:

```json
{
  "freehand": 1,
  "tablet": "supernote",
  "timeZone": "<their time zone, for example America/New_York>",
  "documents": { "folder": "Supernote/Document", "folderId": "<id>" },
  "proofs": { "folder": "Supernote/Document/proofs", "folderId": "<id>" },
  "copies": { "folder": "Supernote/Document/study", "folderId": "<id>" },
  "sent": { "folder": "freehand/sent", "folderId": "<id>" },
  "notebooks": { "folder": "Supernote/Note", "folderId": "<id>" },
  "pages": { "state": "<state folder in their notes>", "notes": "<where notes go>" }
}
```

`notebooks` and `pages` are only for reading pages. `timeZone` dates what the script sends; without it the script uses its own, which is UTC as shipped. Then:

```sh
freehand check-settings <settings.json>
```

Fix anything it reports, then upload the file into `freehand/` with the Drive connector (`create_file`, `application/json`, `disableConversionToGoogleType: true`). If a `settings.json` is already there, the person may have set it up before: show them the differences and ask before replacing it. The connector can't rewrite a file it didn't create, so a replacement is a new file and the old one goes to the trash.

## 4. Your AI's side

If "Start local" is done, so is this. Otherwise:

```sh
npm install -g @savdevarney/freehand     # Node 22.18+
freehand skills                          # or: freehand skills --to <the agent's skills folder>
freehand init --chromium                 # the browser Freehand prints with; only to send markdown or web articles
```

In a clone of Freehand, `npm ci && npm run check` and `npm run skills:link` do the same.

## 5. Their side: one timed list

Send this as one list, with the times, so it can be done in one sitting. Fill in their folder id and the account name.

1. **Install the freehand script (about 5 minutes):** `script/README.md`, steps 2 to 6. Paste `script/dist/Code.js` and the manifest, add the script property `FREEHAND_FOLDER_ID` = `<the freehand folder's id>`, run `setup`, and allow access.
2. **The panel in Docs (about 2 minutes):** in the script editor, Deploy, Test deployments, Google Workspace Add-on, Install.
3. **Optional, pages read automatically (about 15 minutes):** copy `skills/read/supernote.example.yml` into their notes repo as `.github/workflows/supernote.yml`, and set the variables and secrets its comments list. The Google service account and sharing the notebooks folder with it are the longest part. Then add the watcher's `GITHUB_TOKEN`, `GITHUB_REPO` and `FOLDER_IDS` to the script (`script/README.md`, step 7) and run `dispatchNow`. Without this, freehand-read works on demand.
4. **Optional, images in Docs (about 5 minutes):** `skills/google-doc-images/README.md`.

If they use clasp, `npm run scripts:create` replaces steps 1's pasting.

## 6. Prove it works

When they say the script is in, check it end to end. Don't ask them to check.

1. **The inbox answers:** drop `{"op": "scan"}` into `freehand/inbox/` as `setup-check.json`, and read `setup-check.done.json` about a minute later. An answer with `"ok": true` means the script runs, found its settings and can see the folders. (A scan also sends any Doc already tagged to go, which is what its tag asks for anyway.) An error says which part is wrong, in plain words.
2. **A first proof:** ask which Doc to try (or make a blank one with a few lines), send it through the inbox (`{"op": "send", "docId": "<id>", "mode": "proof"}`), and tell them to sync the e-ink device. The proof is in their proofs folder, and the Doc's description says `freehand: proof 1 sent <date>`.
3. **Reading, if they asked for it:** a first `freehand pages scan --since <a date they choose>` lists the pages waiting, and `freehand pages status` shows the counts. Both use the state folder in their config; `--state <dir>` names another.

## 7. Write down where things are

In their notes, or wherever their AI looks first: the account the script runs as, the `freehand` folder's id, the inbox's id (from the script's `status`), and which optional parts are on. The next session then starts from that note, rather than searching Drive again.

## Add a repo to Send to paper

So a repo's `paper.yml` reaches the device on every push (freehand-send, "A git repo"). **One ask:** which repos (and, if it isn't obvious, the person's time zone). Then do all of this yourself and come back only with what needs them.

1. **For each repo,** in a checkout of its default branch:
   ```sh
   freehand add-repo <checkout> --time-zone <their zone> [--branch <default branch>]
   ```
   It writes `paper.yml` (an empty queue, with examples in its comments) unless there is one, and `.github/workflows/send-to-paper.yml`, and prints the repo's `owner/name`. Commit them the way that repo takes changes: its own rules first (a pull request if it reviews everything), else straight to its default branch. Nothing runs until the workflow is on that branch.
2. **Tell the script.** Add each `owner/name` to `freehand/repos.json` in Drive (`{"repos": ["owner/name", ...]}`) with the Drive connector: create it if it isn't there (then the connector can update it later), else update it. If the connector can't update it because another account made it, ask the person to add the lines, or set the script property `GITHUB_REPOS` instead.
3. **Check, with the inbox:** drop `{"op": "paper"}` into `freehand/inbox/` and read `paper.done.json` a minute later. Each repo says `ok`, or what's wrong:
   - `no token for <owner>`: the one step that needs the person. A fine-grained token belongs to one owner (a user or an organization), so each owner needs its own: github.com/settings/personal-access-tokens, Generate new token, **Resource owner** `<owner>`, **Only select repositories** (the ones added) or All repositories, **Repository permissions: Actions, Read and write**, a year's expiry. Then in the script's Project Settings, Script properties: `GITHUB_TOKEN_<OWNER>` (the owner upper-cased, other characters as `_`: `my-org` is `GITHUB_TOKEN_MY_ORG`); `GITHUB_TOKEN` covers any owner without its own. If a token for that owner exists but lists only some repos, they **edit** it (its page, Repository access) and add the new ones: the token's value doesn't change, so nothing else needs setting.
   - `listing artifacts: GitHub says 404` (or 403): the token can't see that repo, or lacks Actions read. Same page, edit the token.
   - No answer at all, or `op` unknown: the script predates multi-repo paper. Install a newer Freehand release (paste its `freehand-Code.js`, or bump the version in their `install-freehand.yml`) and check again.
4. **Tell them** which repos are ready, and that sending is now an edit to `paper.yml` and a push. If a repo is also under `repos:` in their watch config it can stay there: `freehand watch` leaves a repo that has the workflow to GitHub, and `freehand send` typed in the repo still sends from their computer.

## Checking an existing install

Run the steps in order, changing nothing yourself: read `settings.json` and run `freehand check-settings` on it, check that every folder id opens, drop a `scan` request in the inbox, and report what's working and the one thing to fix first.
