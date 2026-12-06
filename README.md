<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/freehand-wordmark-dark.svg">
    <img src="brand/freehand-wordmark.svg" alt="Freehand" width="320">
  </picture>
</h1>

Keep your pen in the loop. Freehand keeps handwriting inside your AI workflow: you read, think and edit by hand on an e-ink device, and an AI reads it all, connects it to what you already know, and hands it back as edits, notes and drafts. Today it's built for a Supernote, Google Docs and Claude.

- **Send anything to your e-ink device** as a PDF made for a pen: a Google Doc, a markdown file, a web article. A **proof** is a round of edits (your marks go back into the source); a **reading copy** stays on the e-ink device (your marks become notes).
- **Your pages come back** to your AI as soon as you sync: new notebook pages, and the marks on proofs and copies.
- **Ask from the page:** lasso your writing, tap ✦ Ask, and talk it through with Claude in a panel beside the page. A ✦ stays on the page to bring the conversation back ([Ask Agent](ask-agent/)).
- **Everything runs on your own things:** start with the `freehand` command on your computer and your sync app ([Start local](#start-local-about-10-minutes)). Add one Apps Script in your Google account when you want it running with the laptop shut. A few skills give your AI agent the rest.

<p align="center">
  <img src="docs/images/ask-photo.jpg" width="360" alt="A Supernote showing Ask Agent: a drawing of a cat was lassoed with the note, what should I name him?, and Claude answers, I'd call him Nib, with a box below to ask a follow-up.">
  <br>
  <sub>Ask Agent on a Supernote: lasso a drawing, ask "what should I name him?", and Claude answers beside the page.</sub>
</p>

**Right now it's a Supernote, Google and Claude loop.** That's what it's built with and used on every day: a Supernote syncing through Google Drive, Google Docs (or markdown) as the source, and Claude, as the agent that runs the skills and the one Ask Agent talks to. It's the only setup tested. Sending PDFs should work for any e-ink device that syncs a folder, and the skills should work with any agent that reads [Agent Skills](https://agentskills.io), but nobody has tried those yet; reading pages and marks back, and Ask Agent, are Supernote-only. Other devices, sync apps, agents and notes systems are where Freehand grows next: [request the one you use](https://github.com/savdevarney/freehand/issues/new?template=request.yml), and [docs/extending.md](docs/extending.md) shows where each one plugs in.

## How it fits together

![The loop: a Google Doc, a markdown file or a web article goes through freehand to your e-ink device as a PDF. Pages and marks come back to your AI when you sync, and your AI hands them back to the source as edits, notes and drafts.](docs/images/loop.svg)

<details>
<summary>The same loop, with the pieces that do each step</summary>

```
  Google Doc ──(tag it, click Send in the Doc, or ask your AI)──┐
                                                                ▼
                                    freehand script (Apps Script, your Google account)
                                    copies the Doc, lays it out for the e-ink device, exports a PDF
                                                                │
  markdown, a web article ──(ask your AI: skills/send/render.ts, skills/send/clip.ts)──┐
                                                                ▼        ▼
                                          your e-ink device's folder in Google Drive  ──sync──▶  e-ink device
                                                                ▲                            │
                                                                └────────── sync ────────────┘
                                                                │
                                 freehand script notices new pages and marks, starts your AI
                                                                ▼
                                 your AI reads them (freehand-read) and applies proofs (freehand-apply)
```

</details>

| Piece | What it is | Status |
|---|---|---|
| [`script/`](script/) **freehand** | The one Apps Script everyone installs: sends tagged Docs (Google's own PDF export), adds a **Freehand panel** to every Doc, does your AI's requests from its inbox within a minute, and watches your e-ink device's folders for new pages and marks. | built, in daily use |
| [`skills/send/`](skills/send/) **freehand-send** (skill) | How your AI sends a Doc, a markdown file or a web article, with the record of what was sent. `render.ts` (markdown to PDF), `clip.ts` (a web page to clean markdown), and **Send to paper** (`paper.example.yml`): a repo's `paper.yml` reaches your e-ink device on every push, through a shared GitHub workflow. | built |
| [`skills/convert/`](skills/convert/) **freehand-convert** (skill) | The one tested route for each conversion: markdown to a Google Doc with its images (one upload, then google-doc-images), a Doc to markdown, a .docx to a Doc, a diagram into a Doc, and which route takes each kind of file to paper. | built |
| [`ask-agent/`](ask-agent/) **Ask Agent** | A Supernote plugin: lasso your writing or select text in a PDF, tap ✦ Ask, and talk it through with Claude in a panel beside the page, through the Claude API or your own Claude agent. Has its own README and build. | built, in daily use |
| [`skills/google-doc-images/`](skills/google-doc-images/) (glue) | Places, replaces and tags images in Google Docs as you, because images inserted through Google's APIs show broken. Optional; useful on its own. | built |
| [`docs/connectors.md`](docs/connectors.md) | What Google's connectors, Apps Script and the e-ink device can and can't do, each with the date it was last tested. The skills link here instead of repeating it. | kept current |
| [`cli/`](cli/) **freehand** (command) | One command for everything that runs on your computer or in CI: `freehand send` (and `render`, `clip` and `paper` underneath it), `marks`, `pages`, `fetch`, `supernote`, `add-repo`, `check-settings`, `freehand init`, and `freehand watch`, the watcher for a laptop: it reads the folders Google Drive for desktop syncs, and with a repo's `paper.yml` saying `placed_by: local` it sends to paper too, with no GitHub at all. `npm link` puts it on your path. How the pieces fit and what's next: [`docs/architecture.md`](docs/architecture.md). | built |
| [`src/core.ts`](src/core.ts) | The rules every part shares (names and rounds, the footer, the page, the Done page, the record, the tag line), as pure functions that run unchanged in Apps Script and in Node. | built |
| [`skills/setup/`](skills/setup/) **freehand-setup** (skill) | Asks a few questions, finds or makes the Drive folders, writes and checks your settings (`check-settings.ts`), links the skills, gives you a short timed list of the steps only you can do, and proves the install works end to end. Also checks an existing install. | built |
| [`skills/adapt/`](skills/adapt/) **freehand-adapt** (skill) | For your fork: where each choice lives (the page, the e-ink device's files, your notes system, your marks, your sources), what every part relies on and must not break, and how to test a change on your real device. | built |
| [`skills/read/`](skills/read/) **freehand-read** (skill) | Reads handwritten notebook pages: `read-pages.ts` tracks every page (new, changed, read, filed) in a small state folder with nothing about what pages say, and draws the ones waiting into a scratch folder; your AI transcribes them in your words and files them into whatever notes system you use. | built |
| [`skills/apply/`](skills/apply/) **freehand-apply** (skill) | Reads the marks on a finished proof and applies them to the source (a Doc, a repo through a pull request, or a file); turns a reading copy's marks into notes. `read-marks.ts` puts each marked page back together, the PDF's page under the ink, and `marks.md` is the guide to reading marks. | built |

## Use one piece, or all of them

Every piece works on its own. Take what you need; nothing here asks you to fork the repo. Releases carry each piece built: [github.com/savdevarney/freehand/releases](https://github.com/savdevarney/freehand/releases).

| You want | Use | You need |
|---|---|---|
| Google Docs on your e-ink device, from a panel in the Doc or a tag | the freehand script ([script/README.md](script/README.md)) | a Google account: paste the release's `freehand-Code.js`, or install it from a repo of yours ([`script/install.example.yml`](script/install.example.yml)) |
| A markdown file or a web article as a PDF to mark up | `freehand send` | Node 22.18+ |
| A repo's docs on the device on every commit | `freehand watch` with `placed_by: local` ([Start local](#start-local-about-10-minutes)), or Send to paper in CI ([`skills/send/paper.example.yml`](skills/send/paper.example.yml)) | nothing more on your computer; in CI, the freehand script and a GitHub token for it |
| Notebook pages and marks back, ready for your AI | `freehand pages`, `freehand marks`, and the freehand-read and freehand-apply skills | Node 22.18+ |
| New pages noticed as soon as you sync | `freehand watch` on your computer, or the script's watcher | either; both together hand off to each other |
| Images in Google Docs that actually display | [google-doc-images](skills/google-doc-images/README.md) | a Google account |
| Claude, from the page you're writing on | [Ask Agent](ask-agent/) | a Supernote |

**The `freehand` command:** `npm install -g @savdevarney/freehand`, then `freehand` lists what it does. From a clone: `npm run build:cli && npm link`, or `node cli/freehand.ts` with no build. Every command runs on Node alone.

## Start local (about 10 minutes)

The quickest way in: everything runs on your computer, and your sync app carries the PDFs to the device and the pages back. No Apps Script, Google Cloud or GitHub token. You need Node 22.18 or later, and your e-ink device syncing to a folder on this computer (Google Drive for desktop, for example).

1. **Install the command:** `npm install -g @savdevarney/freehand`
2. **Set it up:** `freehand init`. It finds your drive and the device's folders, asks which repos should send to paper, writes `~/.freehand/config.yml`, downloads the Chromium it prints with (about 100 MB, once), and sends a test page. Sync the device and the page is in your reading copies.
3. **Send a file, a web page or a Google Doc:** `freehand send notes.md` sends a proof, and `freehand send <web address>` a reading copy of an article. For a Google Doc, download it as markdown (File, Download, Markdown) and run `freehand send "<Doc name>.md" --doc "<the Doc's link>"`.
4. **Send a repo:** put a `paper.yml` at its root with `placed_by: local` and the files to send (`copies: [docs/]` keeps a whole folder on the device) ([skills/send/SKILL.md](skills/send/SKILL.md), "Where things go"). Commit, and `freehand send` in the repo sends what's due. So does the watcher's next check.
5. **Watch:** `freehand watch` while you work, or `freehand watch --install` to check every minute in the background (macOS). New notebook pages are recorded and drawn for your AI, and `then:` in the config can start it: `claude -p "read my new pages in $FREEHAND_PAGES"`. `freehand watch --status` shows what it watches and what it has handled. Ctrl-C stops it cleanly, even in the middle of a check (nothing half-done is remembered; it exits 130, or 143 for SIGTERM).
6. **See what came back:** `freehand marks scan` lists every marked PDF Freehand sent, and says which proofs are ready to apply. `--since <day>` keeps what changed since a day, and `--state <folder>` remembers what you've seen ([review your marks](https://freehand.sh/docs/how-to/review-your-marks/)).
7. **Give your AI the skills:** `freehand skills` links them into Claude Code, so "apply my proof" and "read my new pages" work. Without an AI, `freehand marks scan --out <folder>` draws the pages and `freehand marks close` closes a round you edited by hand.

That's the whole loop, on your computer. The tutorials walk it: [an article to read](https://freehand.sh/docs/tutorials/first-article/), or a draft to edit, as [a Google Doc](https://freehand.sh/docs/tutorials/first-doc-loop/) or [a file in a git repo](https://freehand.sh/docs/tutorials/first-repo-loop/). If something doesn't arrive, [start here](https://freehand.sh/docs/how-to/when-something-doesnt-arrive/).

It stops while the computer is off. To keep sending and reading with the laptop shut, install everything below. A repo moves to CI by changing `placed_by: local` back to `workflow`.

## Install everything (about 20 minutes)

You need a Google account your e-ink device syncs to (Google Drive), Node 22.18 or later, and an AI agent that uses [Agent Skills](https://agentskills.io) (Claude Code, for example).

Or let your AI **set it up for you**: after steps 1 and 5 (the code, and the skills linked), say "set up Freehand". freehand-setup makes the folders and settings (step 2), gives you a short timed list for the script (steps 3, 4 and 6), and checks the whole install once you are done.

1. **Get the code.**
   ```sh
   git clone https://github.com/savdevarney/freehand && cd freehand
   npm ci && npm run check
   ```
2. **Make a `freehand` folder in Google Drive** with a `sent` folder inside it, and a `proofs` folder in your e-ink device's folder (for a Supernote, `Supernote/Document/proofs`). Copy [`settings.example.json`](settings.example.json) into the `freehand` folder as `settings.json` and fill in the folder IDs (the last part of each folder's web address).
3. **Install the freehand script** in the Google account that can edit those folders. Pick one:
   - **Paste** (no tools): [script/README.md](script/README.md), "Install". Paste `script/dist/Code.js` and `script/dist/appsscript.json`.
   - **clasp:** turn on the Apps Script API at [script.google.com/home/usersettings](https://script.google.com/home/usersettings), then `npx clasp login` and `npm run scripts:create`.
   - **From a repo of yours:** copy [`script/install.example.yml`](script/install.example.yml) into a private repo and add the secrets it lists; it installs the release it names, and moving to a newer one is a one-line change.

   Then, in the script editor: Project Settings, Script properties, add `FREEHAND_FOLDER_ID` (your `freehand` folder's ID), and run `setup`, allowing access when Google asks.
4. **Turn on the panel in Docs:** in the script editor, Deploy, Test deployments, Google Workspace Add-on, **Install**. Open any Google Doc: Freehand is in the side panel on the right.
5. **Give your AI the skills:** `freehand skills` links them into Claude Code (`~/.claude/skills`); for another agent, `freehand skills --to <its skills folder>` (in a clone, `npm run skills:link` is the same), or copy the skill folders (`skills/send/`, `skills/convert/`, `skills/apply/`, `skills/read/`, `skills/setup/`, `skills/adapt/`, `skills/google-doc-images/`) and `docs/` there (the skills read `../docs/connectors.md`).
6. **Optional, pages back to your AI:** copy [`skills/read/supernote.example.yml`](skills/read/supernote.example.yml) into your notes repo as `.github/workflows/supernote.yml` and set what its comments list (a read-only Google service account, your notebooks folder, and an Anthropic API key if Claude should read the pages for you). Then give the script the watcher's settings ([script/README.md](script/README.md), step 7): every sync starts that workflow, which downloads the changed notebooks, records each page and has your AI read the new ones.
7. **Optional, images in Docs:** [skills/google-doc-images/README.md](skills/google-doc-images/README.md).

**Try it:** open a Google Doc, click **Send as a proof** in the Freehand panel, wait a minute, and sync your e-ink device. The proof is in your proofs folder, and the Doc's description says `freehand: proof 1 sent <date>`.

## Use it

**A Google Doc.** Three ways, all ending in the same place:
- **The panel:** Send as a proof, or Send as a reading copy (pick a folder on the e-ink device).
- **The tag:** a line in the Doc's Drive description (Details, Description), checked every five minutes. The script writes back what it did, so the line always shows the state.
  ```
  freehand: proof                                send one round now
  freehand: proof 2 sent 2026-11-30              round 2 went out
  freehand: copy, folder: study/papers           keep a reading copy current there
  freehand: proof, error: <what went wrong>      skipped until you edit the line
  ```
- **Ask your AI:** "send this Doc to my Supernote". It asks the script through its inbox and the proof lands within a minute.

**A markdown file** (in a git repo or anywhere): ask your AI. A repo can list standing copies and proofs to send in a `paper.yml` ([skills/send/SKILL.md](skills/send/SKILL.md), "Where things go").

**A web article:** "clip this to my e-ink device" plus a link. Ads, pop-ups and clutter are stripped, images kept, links still tappable. Paywalled sites go through your own signed-in browser; Freehand never works around a paywall or a bot check.

**Every proof** is a new file with its round in the name, every page names its source and version, and the last page has a **Done** box: nothing is applied until you tick it.

## Keeping the scripts current

Apps Script lives in Google, not in git. To move to a newer release: paste its `freehand-Code.js` again; or change the version in your `install-freehand.yml` ([`script/install.example.yml`](script/install.example.yml)) and push; or, from a clone, `npm run scripts:push`. Updates replace the code only: your script properties, triggers and the panel's install stay. Freehand's own repo deploys nobody's script, its maintainer's included: everyone installs a release the same way.

## Working on Freehand

Start with [CONTRIBUTING.md](CONTRIBUTING.md) and [docs/extending.md](docs/extending.md). TypeScript throughout, run directly by Node 22.18+. `npm run check` type-checks everything (the Apps Script against Google's own types), fails if `script/dist/` is stale, and runs the tests, which run the built script against a fake Google Drive. `npm run build` rebuilds `script/dist/Code.js`. CI runs the same check ([`.github/workflows/check.yml`](.github/workflows/check.yml)).

```
README.md               this guide
settings.example.json   the settings your freehand folder needs
src/                    the shared rules, with tests: core.ts (sending), watch.ts (watching), place.ts (placing),
                        ink/ (reading pages and marks, for any device) and devices/ (each device's file format)
cli/                    the freehand command (freehand.ts), freehand watch (watch.ts, config.ts, steps.ts) and placing on disk (place.ts)
script/                 the freehand Apps Script: main.ts, watch.ts, panel.ts; dist/ is what gets installed
skills/                 the skills your AI uses, one folder each:
  send/                 freehand-send: SKILL.md, render.ts, clip.ts
  convert/              freehand-convert: SKILL.md (which route for each conversion)
  apply/                freehand-apply: SKILL.md, marks.md, read-marks.ts
  read/                 freehand-read: SKILL.md, read-pages.ts, fetch-notebooks.ts, supernote.example.yml (the workflow)
  setup/                freehand-setup: SKILL.md, check-settings.ts
  adapt/                freehand-adapt: SKILL.md (changing a fork for your own setup)
  google-doc-images/    optional glue for images in Docs: SKILL.md, README.md, apps-script/
docs/connectors.md      what the tools can and can't do, with test dates
docs/architecture.md    how the pieces fit, where each can run, and what's next
docs/extending.md       where new devices, formats and places plug in; docs/images/ holds its diagrams
brand/                  the mark, the wordmark, Sav Hand, and draw.py, which draws them and the diagrams
site/                   freehand.sh: one static page, plus the docs built into site/docs
docs-site/              the docs at freehand.sh/docs (Starlight, in the Diátaxis layout); `npm run docs` builds them
.github/workflows/      check; release (tags); the shared workflows: send-to-paper, read-notebooks, deploy-script
tools/                  md-to-docs.ts (markdown to a blank Doc), deploy-scripts.ts (clasp)
```

## Make it yours, or make it better

Freehand started as one person's setup: a Supernote, Google Drive, Google Docs and a markdown notes repo. It's built to grow past that. [docs/extending.md](docs/extending.md) maps the seams where a new device, format, sync app or notes system plugs in, what each piece must keep, and the open work. The first big piece is a device profile, so a reMarkable or a Boox is one file. [CONTRIBUTING.md](CONTRIBUTING.md) has the steps.

Step by step, with what you should see at each one: [your first proof](https://freehand.sh/docs/tutorials/first-proof/). Rather not type commands? [Have your AI set Freehand up](https://freehand.sh/docs/how-to/have-your-ai-set-it-up/).

For your own taste (your marks, your folders, your page), fork it: ask your AI to "adapt Freehand for my <device or tool>", and freehand-adapt knows where each choice lives and what must not break.

**Ask for what you'd use:** [request a device, app or agent](https://github.com/savdevarney/freehand/issues/new?template=request.yml), or thumbs-up a [request that's already there](https://github.com/savdevarney/freehand/issues?q=is%3Aissue+is%3Aopen+label%3Aenhancement). The most-wanted get built first. Freehand is free and open source, and [sponsors'](https://github.com/sponsors/savdevarney) requests go to the front of the list.

## Privacy

Freehand has no server, no account and no analytics: nothing you send or write goes to its author. It runs in places that are already yours.

- **On your computer,** the command reads the files and folders you name, and the PDFs travel through your own sync app. Sending a web article fetches that page, and an ad blocker's filter lists from GitHub.
- **Your AI** reads your marks and pages from pictures, so those pictures go to your AI's provider, under your account with them.
- **The script,** if you install it, runs as you in your Google account. It acts only on the Docs you tag and the folders in your settings, but Google has no permission that narrow, so it asks for access to all of your Drive and Docs.
- **Send to paper,** if you use it, leaves each PDF on GitHub as a workflow artifact until the script places it (14 days at most).
- **The records** of what was sent, with a copy of the text as printed, live in your own Drive.

[What Freehand can see](https://freehand.sh/docs/explanation/what-freehand-can-see/) has all of it.

Ask Agent sends Claude only what you ask about: a picture of what you lassoed and the pages around it, or the passage you selected and a picture of its page, plus your note. It goes straight from the e-ink device to Anthropic's API with your own key ([details](ask-agent/README.md)).

## License

MIT. See [LICENSE](LICENSE). The Supernote reader in `src/devices/supernote/` follows [supernotelib](https://github.com/jya-dev/supernote-tool), which is Apache-2.0: see the [notice](src/devices/supernote/NOTICE.md) beside it.
