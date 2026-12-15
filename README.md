<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/freehand-wordmark-dark.svg">
    <img src="brand/freehand-wordmark.svg" alt="Freehand" width="320">
  </picture>
</h1>

Keep your pen in the loop. Freehand keeps handwriting inside your AI workflow: you read, think and edit by hand on an e-ink device, and an AI reads it all, connects it to what you already know, and hands it back as edits, notes and drafts. Today it's built for a Supernote, and sends a Google Doc, a markdown file or a web article.

- **Send anything to your e-ink device** as a PDF made for a pen: a Google Doc, a markdown file, a web article. A **proof** is a round of edits (your marks go back into the source); a **reading copy** stays on the e-ink device (your marks become notes).
- **Your pages come back** to your AI as soon as you sync: new notebook pages, and the marks on proofs and copies.
- **Ask from the page:** lasso your writing, tap ✦ Ask, and talk it through with Claude in a panel beside the page. A ✦ stays on the page to bring the conversation back ([Ask Agent](ask-agent/)).
- **Everything runs on your own things:** start with the `freehand` command on your computer and your sync app ([Start local](#start-local-about-10-minutes)). Add one Apps Script in your Google account when you want it running with the laptop shut. A few skills give your AI agent the rest.

**Docs:** [freehand.sh/docs](https://freehand.sh/docs/) has the tutorials, the guides and the reference. Start with [your first proof](https://freehand.sh/docs/tutorials/first-proof/), step by step, with what you should see at each one. Rather not type commands? [Have your AI set Freehand up](https://freehand.sh/docs/how-to/have-your-ai-set-it-up/).

<p align="center">
  <img src="docs/images/ask-photo.jpg" width="360" alt="A Supernote showing Ask Agent: a drawing of a cat was lassoed with the note, what should I name him?, and Claude answers, I'd call him Nib, with a box below to ask a follow-up.">
  <br>
  <sub>Ask Agent on a Supernote: lasso a drawing, ask "what should I name him?", and Claude answers beside the page.</sub>
</p>

**Right now it's built for a Supernote that syncs through Google Drive,** with a Google Doc, a markdown file or a web article as the source. That's the setup it's used on every day. The skills are plain files in the [Agent Skills](https://agentskills.io) format, so any AI agent that can run commands and read pictures can follow them ([use your own AI agent](https://freehand.sh/docs/how-to/use-your-own-ai-agent/)); Ask Agent talks to Claude. Sending PDFs should work for any e-ink device that syncs a folder, but nobody has tried one yet; reading pages and marks back is built for a Supernote, and Ask Agent is Supernote-only. **A reMarkable is the next device, and it's early:** Its reader, and its ways of sending (reMarkable's cloud, or a USB cable), are written from the open reMarkable projects' code and set up with `freehand init --device remarkable`, but they haven't been tested on a tablet yet ([the plan](docs/proposals/remarkable.md), [how to try it](https://freehand.sh/docs/how-to/use-a-remarkable/)). Other devices, sync apps and notes systems come after: [request the one you use](https://github.com/savdevarney/freehand/issues/new?template=request.yml), and [docs/extending.md](docs/extending.md) shows where each one plugs in.

## How it fits together

![The loop: a Google Doc, a markdown file or a web article goes through freehand to your e-ink device as a PDF. Pages and marks come back to your AI when you sync, and your AI hands them back to the source as edits, notes and drafts.](docs/images/loop.svg)

<details>
<summary>The same loop, with the pieces that do each step</summary>

```
  markdown, a web article, a downloaded Google Doc ──▶ freehand send ───────────┐
  a repo's paper.yml ──▶ freehand send or freehand watch, on your computer,     │
       or Send to paper in GitHub Actions (the freehand script places it) ──────┤
  Google Doc ──(a tag, the panel, or your AI)──▶ freehand script, in your       │
       Google account: copies the Doc, lays it out, exports a PDF ──────────────┤
                                                                                ▼
                                                the device's folder in your drive ──sync──▶ e-ink device
                                                               ▲                                  │
                                                               └────────────── sync ──────────────┘
                                                               │
       freehand watch (your computer), or the freehand script (laptop shut),
       notices new pages and marks, and starts your AI
                                                               ▼
       your AI reads them (freehand-read) and applies proofs (freehand-apply)
```

</details>

| Piece | What it is | Status |
|---|---|---|
| [`script/`](script/) **freehand** | The one Apps Script everyone installs: sends tagged Docs (Google's own PDF export), adds a **Freehand panel** to every Doc, does your AI's requests from its inbox within a minute, and watches your e-ink device's folders for new pages and marks. | built, in daily use |
| [`skills/send/`](skills/send/) **freehand-send** (skill) | How your AI sends a Doc, a markdown file or a web article, with the record of what was sent. `render.ts` (markdown to PDF), `clip.ts` (a web page to clean markdown), and **Send to paper** (`send-to-paper.ts`): a repo's `paper.yml` says what goes to paper, and `freehand send`, the watcher or a shared GitHub workflow (`paper.example.yml`) sends what's due. | built |
| [`skills/convert/`](skills/convert/) **freehand-convert** (skill) | The one tested route for each conversion: markdown to a Google Doc with its images (one upload, then google-doc-images), a Doc to markdown, a .docx to a Doc, a diagram into a Doc, and which route takes each kind of file to paper. | built |
| [`ask-agent/`](ask-agent/) **Ask Agent** | A Supernote plugin: lasso your writing or select text in a PDF, tap ✦ Ask, and talk it through with Claude in a panel beside the page, through the Claude API or your own Claude agent. Has its own README and build. | built, in daily use |
| [`skills/google-doc-images/`](skills/google-doc-images/) (glue) | Places, replaces and tags images in Google Docs as you, because images inserted through Google's APIs show broken. Optional; useful on its own. | built |
| [`docs/connectors.md`](docs/connectors.md) | What Google's connectors, Apps Script and the e-ink device can and can't do, each with the date it was last tested. The skills link here instead of repeating it. | kept current |
| [`cli/`](cli/) **freehand** (command) | One command for everything that runs on your computer or in CI: `freehand send` (and `render`, `clip` and `paper` underneath it), `marks`, `pages`, `watch`, `init`, `skills`, `add-repo`, `check-settings`, `supernote`, `remarkable` and `fetch`. `freehand watch` is the watcher for a laptop: it reads the folders Google Drive for desktop syncs, and with a repo listed in its config it sends that repo to paper too, with no GitHub at all. `npm install -g @savdevarney/freehand` puts it on your path. How the pieces fit and what's next: [`docs/architecture.md`](docs/architecture.md). | built |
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
| A repo's docs on the device | `freehand send` in the repo when you say so, `freehand watch` with the repo in its config for every commit ([Start local](#start-local-about-10-minutes)), or Send to paper in CI for every push ([`skills/send/paper.example.yml`](skills/send/paper.example.yml)). They work together: the watcher leaves a repo to its workflow, and a typed `freehand send` always sends | nothing more on your computer; in CI, the freehand script and a GitHub token for that repo |
| Notebook pages and marks back, ready for your AI | `freehand pages`, `freehand marks`, and the freehand-read and freehand-apply skills | Node 22.18+ |
| New pages noticed as soon as you sync | `freehand watch` on your computer, or the script's watcher | either; both together hand off to each other |
| An image on a page of a notebook, to write on and around | `freehand supernote note` and `freehand supernote add` ([guide](https://freehand.sh/docs/how-to/put-an-image-in-a-notebook/)) | a Supernote; experimental |
| Images in Google Docs that actually display | [google-doc-images](skills/google-doc-images/README.md) | a Google account |
| Claude, from the page you're writing on | [Ask Agent](ask-agent/) | a Supernote |

**The `freehand` command:** `npm install -g @savdevarney/freehand`, then `freehand` lists what it does. From a clone: `npm run build:cli && npm link`, or `node cli/freehand.ts` with no build. Every command runs on Node alone.

## Start local (about 10 minutes)

The quickest way in: everything runs on your computer, and your sync app carries the PDFs to the device and the pages back. No Apps Script, Google Cloud or GitHub token. You need Node 22.18 or later, and your e-ink device syncing to a folder on your computer (Google Drive for desktop, for example). Freehand is used every day on a Mac; on Linux or Windows nobody has reported trying it.

1. **Install the command:** `npm install -g @savdevarney/freehand`
2. **Set it up:** `freehand init`. It finds your drive and the device's folders, asks which repos should send to paper, writes `~/.freehand/config.yml`, downloads the Chromium it prints with (about 100 MB, once), and sends a test page. Sync the device and the page is in your reading copies.
3. **Send a file, a web page or a Google Doc:** `freehand send notes.md` sends a proof, and `freehand send <web address>` a reading copy of an article. For a Google Doc, download it as markdown (File, Download, Markdown) and run `freehand send "<Doc name>.md" --doc "<the Doc's link>"`.
4. **Send a repo:** put a `paper.yml` at its root with the files to send (`copies: [docs/]` keeps a whole folder on the device) ([the paper.yml reference](https://freehand.sh/docs/reference/paper-yml/)). Commit, and `freehand send` in the repo sends what's due. So does the watcher's next check, for a repo listed in your config. Sending twice changes nothing: a copy that is already current is left as it is, marks and all ([keep a repo's docs on paper](https://freehand.sh/docs/how-to/keep-a-repo-on-paper/)).
5. **Watch:** `freehand watch` while you work, or `freehand watch --install` to check every minute in the background (macOS; on Linux, run `freehand watch --once` from cron). New notebook pages are recorded and drawn for your AI, and `then:` in the config can start it: `claude -p "read my new pages in $FREEHAND_PAGES"`. `freehand watch --status` shows what it watches and what it has handled. Ctrl-C stops it cleanly, even in the middle of a check (nothing half-done is remembered; it exits 130, or 143 for SIGTERM).
6. **See what came back:** `freehand marks scan` lists every marked PDF Freehand sent, and says which proofs are ready to apply. `--since <day>` keeps what changed since a day, and `--state <folder>` remembers what you've seen ([review your marks](https://freehand.sh/docs/how-to/review-your-marks/)).
7. **Give your AI the skills:** `freehand skills` links them into Claude Code (`~/.claude/skills`), so "apply my proof" and "read my new pages" work. For another agent, `freehand skills --to <its skills folder>` ([use your own AI agent](https://freehand.sh/docs/how-to/use-your-own-ai-agent/)). Without an AI, `freehand marks scan --out <folder>` draws the pages and `freehand marks close` closes a round you edited by hand.

That's the whole loop, on your computer. The tutorials walk it: [an article to read](https://freehand.sh/docs/tutorials/first-article/), or a draft to edit, as [a Google Doc](https://freehand.sh/docs/tutorials/first-doc-loop/) or [a file in a git repo](https://freehand.sh/docs/tutorials/first-repo-loop/). If something doesn't arrive, [start here](https://freehand.sh/docs/how-to/when-something-doesnt-arrive/).

It stops while the computer is off. To keep sending and reading with the laptop shut, step up to the cloud, below.

## Step up to the cloud (about 20 minutes)

The cloud adds what a computer can't do while it's shut, and what only happens inside a Google account: a Doc sent from a line in its description or a panel in the Doc, a repo sent on every push, and notebook pages read as soon as you sync. Take one piece and leave the rest. [Step up to the cloud](https://freehand.sh/docs/how-to/step-up-to-the-cloud/) says what each piece adds and what it needs. The **freehand script** comes first, because every other piece leans on it.

Or let your AI **set it up for you**: with the skills linked (`freehand skills`), say "set up Freehand". freehand-setup asks a few questions, makes the folders and settings, gives you a short timed list of the steps only you can do in Google, and checks the whole install once you're done.

1. **Install the freehand script** in the Google account that can edit your device's folder. Pick one:
   - **Paste** (no tools): [script/README.md](script/README.md), "Install". Paste the release's `freehand-Code.js` and `freehand-appsscript.json`.
   - **From a repo of yours:** copy [`script/install.example.yml`](script/install.example.yml) into a private repo and add the secrets it lists ([the guide](https://freehand.sh/docs/how-to/install-the-apps-script/)); it installs the release it names, and moving to a newer one is a one-line change.
   - **From a clone, with clasp:** turn on the Apps Script API at [script.google.com/home/usersettings](https://script.google.com/home/usersettings), then `npx clasp login` and `npm run scripts:create`.

   Then, in the script editor: Project Settings, Script properties, add `FREEHAND_FOLDER_ID` (your `freehand` folder's ID, the last part of its web address), and run `setup`, allowing access when Google asks.
2. **Give the script your settings.** `freehand init` wrote `freehand/settings.json` in your drive, with folder paths. The script also wants each folder's Drive ID: the [settings reference](https://freehand.sh/docs/reference/settings-json/) says where they go, and `freehand check-settings` checks the file before you put it back. Starting without `freehand init`? Make a `freehand` folder in your drive with a `sent` folder inside it, and a `proofs` folder in your device's folder (for a Supernote, `Supernote/Document/proofs`), and fill in [`settings.example.json`](settings.example.json) as `freehand/settings.json`.
3. **Turn on the panel in Docs:** in the script editor, Deploy, Test deployments, Google Workspace Add-on, **Install**. Open any Google Doc: Freehand is in the side panel on the right.
4. **Optional, a repo sent on every push:** in a checkout, `freehand add-repo .` adds the Send to paper workflow; commit it, and give the script a token for that repo ([keep a repo's docs on paper](https://freehand.sh/docs/how-to/keep-a-repo-on-paper/)). `freehand watch` leaves a repo alone once it has the workflow, and `freehand send` in the repo still sends from your computer when you ask.
5. **Optional, pages back to your AI with the laptop shut:** copy [`skills/read/supernote.example.yml`](skills/read/supernote.example.yml) into your notes repo as `.github/workflows/supernote.yml` and set what its comments list (a read-only Google service account, your notebooks folder, and an Anthropic API key if Claude should read the pages for you). Then give the script the watcher's settings ([script/README.md](script/README.md), step 7): every sync starts that workflow, which downloads the changed notebooks, records each page and has your AI read the new ones.
6. **Optional, let the two hand off:** with `alive: freehand/inbox` in `~/.freehand/config.yml`, `freehand watch` does the reading while your computer is on, and the script takes over ten minutes after it sleeps.
7. **Optional, images in Docs:** [skills/google-doc-images/README.md](skills/google-doc-images/README.md).

**Try it:** open a Google Doc, click **Send as a proof** in the Freehand panel, wait a minute, and sync your e-ink device. The proof is in your proofs folder, and the Doc's description says `freehand: proof 1 sent <date>`.

## Use it

**A Google Doc,** with the freehand script installed. Three ways, all ending in the same place (without the script, download the Doc as markdown and `freehand send` it: [Start local](#start-local-about-10-minutes), step 3):
- **The panel:** Send as a proof, or Send as a reading copy (pick a folder on the e-ink device).
- **The tag:** a line in the Doc's Drive description (Details, Description), checked every five minutes. The script writes back what it did, so the line always shows the state.
  ```
  freehand: proof                                send one round now
  freehand: proof 2 sent 2026-11-30              round 2 went out
  freehand: copy, folder: study/papers           keep a reading copy current there
  freehand: proof, error: <what went wrong>      skipped until you edit the line
  ```
- **Ask your AI:** "send this Doc to my Supernote". It asks the script through its inbox and the proof lands within a minute.

**A markdown file** (in a git repo or anywhere): `freehand send <file>`, or ask your AI. A repo can list standing copies and proofs to send in a `paper.yml` ([the paper.yml reference](https://freehand.sh/docs/reference/paper-yml/)).

**A web article:** `freehand send <web address>`, or "clip this to my e-ink device" plus a link. Ads, pop-ups and clutter are stripped, images kept, links still tappable. Paywalled sites go through your own signed-in browser; Freehand never works around a paywall or a bot check.

**An image into a notebook** (Supernote, experimental): `freehand supernote note` makes a notebook with a page for each image, and `freehand supernote add` puts one on a new page of a notebook you have ([put an image in a notebook](https://freehand.sh/docs/how-to/put-an-image-in-a-notebook/)).

**Your marks, back:** `freehand marks scan` lists what you marked, and "apply my proof" has your AI make the edits ([apply a proof](https://freehand.sh/docs/how-to/apply-a-proof/)); a reading copy's marks become notes ([the guide](https://freehand.sh/docs/how-to/turn-a-copys-marks-into-notes/)).

**Every proof** is a new file with its round in the name, every page names its source and version, and the last page has a **Done** box: nothing is applied until you tick it.

## Keeping it current

**The command:** `npm install -g @savdevarney/freehand` again gets the newest release; run `freehand skills` after it, which adds any new skill. [Update or remove Freehand](https://freehand.sh/docs/how-to/update-or-remove-freehand/) has the rest, and how to take every piece off again.

**The script** names a release of its own, so it moves when you move it. Apps Script lives in Google, not in git. To move to a newer release: paste its `freehand-Code.js` again; or change the version in your `install-freehand.yml` ([`script/install.example.yml`](script/install.example.yml)) and push; or, from a clone, `npm run scripts:push`. Updates replace the code only: your script properties, triggers and the panel's install stay. Freehand's own repo deploys nobody's script, its maintainer's included: everyone installs a release the same way.

## Working on Freehand

Start with [CONTRIBUTING.md](CONTRIBUTING.md) and [docs/extending.md](docs/extending.md); [AGENTS.md](AGENTS.md) has the conventions an AI agent follows here.

```sh
git clone https://github.com/savdevarney/freehand && cd freehand
npm ci && npm run check
```

TypeScript throughout, run directly by Node 22.18+. `npm run check` type-checks everything (the Apps Script against Google's own types), fails if `script/dist/` is stale, and runs the tests, which run the built script against a fake Google Drive. `npm run build` rebuilds `script/dist/Code.js`, and `npm run docs` builds the docs and checks their links. One of the tests ([`tools/lockstep.test.ts`](tools/lockstep.test.ts)) keeps the skills, the docs and this README in step with the commands: it fails when one of them names a command, an option or a file that isn't there. CI runs the same check ([`.github/workflows/check.yml`](.github/workflows/check.yml)).

```
README.md               this guide
AGENTS.md               the conventions for an AI agent changing the code
CONTRIBUTING.md         how to send a change
SECURITY.md             how to report a problem, and how a release is kept safe
paper.yml               what this repo itself keeps on paper
settings.example.json   the settings your freehand folder needs
src/                    the shared rules, with tests: core.ts (sending), watch.ts (watching), place.ts (placing),
                        args.ts and command.ts (what every command shares), ink/ (reading pages and marks,
                        for any device) and devices/ (each device's file format)
cli/                    the freehand command (freehand.ts): send.ts, init.ts, skills.ts, freehand watch (watch.ts,
                        watcher.ts, config.ts, steps.ts), placing on disk (place.ts), the browser it prints with (chromium.ts)
script/                 the freehand Apps Script: main.ts, watch.ts, panel.ts, paper.ts; dist/ is what gets installed
skills/                 the skills your AI uses, one folder each:
  send/                 freehand-send: SKILL.md, render.ts, clip.ts, send-to-paper.ts, paper.example.yml (the workflow)
  convert/              freehand-convert: SKILL.md (which route for each conversion)
  apply/                freehand-apply: SKILL.md, marks.md, read-marks.ts, scan-marks.ts, draw-marks.ts
  read/                 freehand-read: SKILL.md, read-pages.ts, fetch-notebooks.ts, supernote.example.yml (the workflow)
  setup/                freehand-setup: SKILL.md, check-settings.ts, add-repo.ts
  adapt/                freehand-adapt: SKILL.md (changing a fork for your own setup)
  google-doc-images/    optional glue for images in Docs: SKILL.md, README.md, apps-script/
ask-agent/              Ask Agent, the Supernote plugin, with its own README, build and docs
docs/connectors.md      what the tools can and can't do, with test dates
docs/architecture.md    how the pieces fit, where each can run, and what's next
docs/extending.md       where new devices, formats and places plug in; docs/images/ holds its diagrams
docs/proposals/         designs as they were written, before they were built
brand/                  the mark, the wordmark, and draw.py, which draws them and the diagrams (Sav Hand, the
                        font they're written in, is not in the repo)
site/                   freehand.sh: one static page, plus the docs built into site/docs
docs-site/              the docs at freehand.sh/docs (Starlight, in the Diátaxis layout); `npm run docs` builds them
.github/workflows/      check; release and ask-agent-release (tags); the shared workflows: send-to-paper,
                        read-notebooks, deploy-script; own-paper (this repo's own Send to paper)
tools/                  md-to-docs.ts (markdown to a blank Doc), deploy-scripts.ts (clasp), lockstep.test.ts and
                        site-links.test.ts (what's written stays in step with what's built), workflows.test.ts
                        (the workflows stay safe to run)
```

## Make it yours, or make it better

Freehand started as one person's setup: a Supernote, Google Drive, Google Docs and a markdown notes repo. It's built to grow past that. [docs/extending.md](docs/extending.md) maps the seams where a new device, format, sync app or notes system plugs in, what each piece must keep, and the open work. The first big piece is a device profile, so a reMarkable or a Boox is one file. [CONTRIBUTING.md](CONTRIBUTING.md) has the steps.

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
