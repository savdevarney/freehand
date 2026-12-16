# A slim script: Google as one place among several

A proposal. Status: draft (2026-12-16), for Sav to decide.

## The idea

The freehand script does two kinds of work today. Some of it can only happen inside Google. The
rest is deciding: what's due, what a file is called, which round comes next, when a copy has
changed enough to send. This proposal keeps the first kind in the script and moves the second into
`src/`, where the CLI and the workflows already share it. The script ends up as Google's connector:
a small, plain piece that notices changes, does what only Google can, and puts files where they're
told.

Then a second cloud (Dropbox, OneDrive) means a second connector, not a second Freehand.

**Who it's for.** Freehand should work for people who don't code, not just people who do. So
nothing here asks anyone to deploy or run a service. Setting up stays at the level it's at, or gets
easier:

- **Don't code:** paste one script, or install one app, and tap Allow.
- **Do code:** the CLI, GitHub Actions, their own AI.

## What has to stay in Google

Three facts fix what the script keeps:

1. **Laying out a Google Doc.** Only Apps Script can resize the images already in a Doc, and
   Google's own PDF export is what makes a Doc look right on paper (`docs/connectors.md`). An
   outside renderer would mean re-drawing every Doc from an export, and Docs would look worse.
2. **Making new files in your Drive.** A GitHub workflow can sign in to Google without a stored key
   (the read-notebooks workflow already does), but it signs in as a service account, and a service
   account has no Drive storage of its own. On a personal Google account it can read files and
   rewrite ones you own, but it can't make a new one. Every proof is a new file. So the script
   places what's sent.
3. **Always on, for free.** The script's every-minute trigger runs with every computer off and
   costs nothing. A scheduled GitHub workflow runs every five minutes at best, and often later.

The Freehand panel in Docs stays too: add-ons only run in Apps Script.

## What leaves the script

Everything that decides, rather than does. Most of the rules already live in `src/` (`core.ts`,
`place.ts`, `watch.ts`), and placing Send-to-paper PDFs already follows `src/place.ts`. What's
still in the script:

| Rule | Where it is now | Where it goes |
|---|---|---|
| Which tagged Docs are due: a proof asked for, a copy changed and then quiet for 30 minutes | `scanTags` in `script/main.ts` | `src/docs.ts`: given the Docs and what was sent, the list to send |
| What an inbox request may ask, and checking it | `handle` and the `Request` type in `script/main.ts` | `src/inbox.ts`, shared with the skills that write requests |
| Which files a `clear` request may trash | `clearFiles` in `script/main.ts` | `src/inbox.ts` |
| Where a Doc's PDF goes, its name and round | spread through `sendDoc` | `src/place.ts`, the same rules a repo's PDFs follow |
| Which repos to pull from, and with which token | `paperRepos` in `script/paper.ts` | `src/paper.ts` |
| The settings file's shape and checks | `Settings` in `script/main.ts` and `script/panel.ts` | `src/settings.ts`, which `freehand check-settings` already half does |

After that, each file in `script/` is Google calls with shared rules in between: list, read, copy,
export, create, rewrite, trash. The tests for the rules move with them and run on Node, so they
run once for every connector.

## The stages

Each one ships on its own and changes nothing anyone sees.

1. **The rules move out.** The table above, one rule per pull request, each with its tests. The
   built `dist/Code.js` stays the one file people paste.
2. **The script says what it is.** A short contract for a connector, written down beside the
   `Store` and `Source` interfaces Freehand already has: *tell me what changed*, *give me this
   file*, *put this file here, new or in place*, *start the reader*. The script, `freehand watch`
   and the disk store are the three today. `docs/architecture.md` and the six seams page point to it.
3. **Setup gets easier for people who don't code.** Today the script asks for script properties
   and folder IDs. Instead, `setup` finds the device's folders itself, writes `settings.json`, and
   asks only for what it can't find. The aim is paste, Run, Allow.
4. **A second cloud, without a server.** Two ways, one for each kind of person:
   - **Don't code:** a small Freehand app for the computer, wrapping `freehand watch`. Dropbox,
     OneDrive and iCloud all keep the device's folders on disk, and `freehand watch` already sends
     and reads through them. Installing an app isn't deploying a service. The catch: the computer
     has to be on.
   - **Do code:** a GitHub workflow that reaches the cloud itself, with rclone or the cloud's own
     API, so it runs with the computer off. This one needs a sign-in token kept as a GitHub secret,
     because Dropbox and OneDrive have no keyless sign-in from GitHub. It's the one place a token
     lives outside its cloud, so it's opt-in and scoped as tightly as each cloud allows.

## What this doesn't do

- **No hosted Freehand.** A service we run would hold access to people's notebooks, which nothing
  in Freehand does today, and broad Drive access means Google's review and a yearly security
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
4. **Which stage first?** I'd start with stage 1: it's the slimming, it's safe, and every later
   stage stands on it.
