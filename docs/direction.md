<picture><source media="(prefers-color-scheme: dark)" srcset="../brand/freehand-mark-dark.svg"><img src="../brand/freehand-mark.svg" alt="Freehand" width="48"></picture>

# One core, many edges

Where Freehand is going, and the rule that gets it there. Draft (2026-12-16), for Sav to decide.

## The north star

Freehand should work with any pen device, any cloud, and any way your words come in or your marks go
back out. Adding one of those should be a small, plain piece that anyone can read, not a second copy
of Freehand.

It should also work for people who don't code, not only for people who do. So nothing here asks
anyone to deploy or run a service. Setting up stays as easy as it is now, or gets easier:

- **Don't code:** paste one script, or install one app, and tap Allow.
- **Do code:** the CLI, GitHub Actions, their own AI.

## The rule: the core decides, the edges do

Freehand has two kinds of code.

- **The core** (`src/`) makes every decision: what's due, what a file is called, which round comes
  next, when a copy has changed enough to send, what a request may ask. It's shared by the CLI, the
  workflows and the script, and its tests run once, on Node, for everyone.
- **The edges** talk to one outside world each, and do only what that world requires. An edge
  doesn't decide. It notices, fetches, places and hands over.

The edges are the [six seams](extending.md):

| Seam | An edge does | Today |
|---|---|---|
| A device | reads its notebooks and marks into the shared JSON | Supernote; reMarkable (early preview) |
| A way in | turns a source into markdown or a Doc | Google Docs, markdown, web articles |
| A page | lays markdown out as a PDF | Freehand's own layout, or a repo's renderer |
| A place | lists, reads, creates and replaces files in one store | Google Drive (the script), a folder on disk (the CLI) |
| A trigger | says what changed, and when | Drive's change list, a synced folder, a git push |
| A way back | files edits and notes into a system | a pull request, a Doc's edits, markdown notes |

When the rule holds, a Boox is one device profile, Dropbox is one place, Notion is one way in, and
Obsidian is one way back. None of them needs a change to the loop.

## How we know it's working

Three signs, and we can check each one:

1. **An edge reads as a list of calls.** If an edge holds an `if` about what's due or what a file is
   called, that rule belongs in the core.
2. **A second edge of the same kind adds no rules.** The reMarkable preview passed this for devices:
   it's one profile, and the tests include a made-up device whose marks live somewhere else.
3. **The rules are tested once.** A rule tested inside an edge gets tested again, or not at all, in
   the next one.

**The freehand script is the clearest test today.** It's the largest edge, and it still decides
things. The work below shrinks it to Google calls with shared rules in between. When that's done,
a second cloud is a second connector, not a second Freehand.

## What has to stay at an edge

Some work really does belong at an edge. Google is the worked example, and three facts fix what its
script keeps:

1. **Laying out a Google Doc.** Only Apps Script can resize the images already in a Doc, and
   Google's own PDF export is what makes a Doc look right on paper (`docs/connectors.md`). An outside
   renderer would mean re-drawing every Doc from an export, and Docs would look worse.
2. **Making new files in your Drive.** A GitHub workflow can sign in to Google without a stored key
   (the read-notebooks workflow already does), but it signs in as a service account, and a service
   account has no Drive storage of its own. On a personal Google account it can read files and
   rewrite ones you own, but it can't make a new one. Every proof is a new file, so the script places
   what's sent.
3. **Always on, for free.** The script's every-minute trigger runs with every computer off and costs
   nothing. A scheduled GitHub workflow runs every five minutes at best, and often later.

The Freehand panel in Docs stays too: add-ons only run in Apps Script.

Every new edge will have facts like these. Write them down beside it, so the next person knows what
stays there and why.

## The work, in stages

Each stage ships on its own and changes nothing anyone sees.

1. **The rules move into the core.** These are still in the script, and each moves in its own pull
   request, with its tests:

   | Rule | Where it is now | Where it goes |
   |---|---|---|
   | Which tagged Docs are due: a proof asked for, a copy changed and then quiet for 30 minutes | `scanTags` in `script/main.ts` | `src/docs.ts`: given the Docs and what was sent, the list to send |
   | What an inbox request may ask, and checking it | `handle` and the `Request` type in `script/main.ts` | `src/inbox.ts`, shared with the skills that write requests |
   | Which files a `clear` request may trash | `clearFiles` in `script/main.ts` | `src/inbox.ts` |
   | Where a Doc's PDF goes, its name and round | spread through `sendDoc` | `src/place.ts`, the same rules a repository's PDFs follow |
   | Which repositories to pull from, and with which token | `paperRepos` in `script/paper.ts` | `src/paper.ts` |
   | The settings file's shape and checks | `Settings` in `script/main.ts` and `script/panel.ts` | `src/settings.ts`, which `freehand check-settings` already half does |

   The built `dist/Code.js` stays the one file people paste.
2. **An edge says what it is.** Write down a short contract for each kind of edge, beside the
   `Store`, `Source` and device profile interfaces Freehand already has. For a place, that's: *tell
   me what changed*, *give me this file*, *put this file here, new or in place*, *start the reader*.
   `docs/architecture.md` and the six seams page point to it.
3. **Setup gets easier for people who don't code.** Today the script asks for script properties and
   folder IDs. Instead, `setup` finds the device's folders itself, writes `settings.json`, and asks
   only for what it can't find. The aim is paste, Run, Allow.
4. **A second cloud, without a server.** Two ways, one for each kind of person:
   - **Don't code:** a small Freehand app for the computer, wrapping `freehand watch`. Dropbox,
     OneDrive and iCloud all keep the device's folders on disk, and `freehand watch` already sends
     and reads through them. Installing an app isn't deploying a service. The catch: the computer
     has to be on.
   - **Do code:** a GitHub workflow that reaches the cloud itself, with rclone or the cloud's own
     API, so it runs with the computer off. It needs a sign-in token kept as a GitHub secret, because
     Dropbox and OneDrive have no keyless sign-in from GitHub. It's the one place a token lives
     outside its cloud, so it's opt-in and scoped as tightly as each cloud allows.

## What this doesn't do

- **No hosted Freehand.** A service we run would hold access to people's notebooks, which nothing in
  Freehand does today, and broad Drive access means Google's review and a yearly security
  assessment. It stays undecided (`docs/architecture.md`) until people ask for something only it
  could give.
- **Nobody's Docs look different.** Docs are still laid out by Google.

## Decisions for Sav

1. **Is the don't-code path Google-only for now?** I'd say yes: it's where the Supernote syncs, and
   the script is the only always-on piece that's free.
2. **Is a desktop app worth building** for people on Dropbox or OneDrive who don't code? Or wait
   until someone asks?
3. **Should the script be listed in Google's Marketplace** someday, so installing it is one button?
   It means Google's review of the Drive access, with a yearly security assessment.
4. **Which stage first?** I'd start with stage 1. It's safe, and every later stage stands on it.

## Help build it

The most useful things to add are edges: a device, a cloud, a way in, a way back. Start with
[extending.md](extending.md), and open an issue for the one you want, so we can agree on its
contract first.
