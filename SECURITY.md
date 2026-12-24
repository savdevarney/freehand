# Security

Freehand runs with a lot of trust: it writes to your Drive, reads your handwriting, and its workflows
run in your repos with your Google sign-in beside them. This page says how to report a problem, what
Freehand does to keep that trust from being turned against you, and what you can do on your side.

## Report a problem

Please report it privately, not in a public issue:
[Report a vulnerability](https://github.com/savdevarney/freehand/security/advisories/new)
(the repo's Security tab). Say what you found, how to make it happen, and what it lets someone do.
Reports about the newest release are the ones that get fixed.

## What each piece can reach

| Piece | Runs as | Can reach |
|---|---|---|
| The `freehand` command | you, on your computer | the files you give it, the folders in `settings.json`, the repos in `~/.freehand/config.yml` |
| The freehand Apps Script | you, in your Google account | your Drive and Docs, and GitHub with the token you gave it (Actions on one repo) |
| The shared workflows | GitHub Actions, in your repo | that repo (to commit what was sent or read), and the secrets you pass by name |
| Ask Agent | the Supernote | the page you ask about, and Claude with your key |

## How a release is kept safe

These are checked on every change by [tools/workflows.test.ts](tools/workflows.test.ts), so they stay true.

- **Every action is pinned to an exact commit,** never a tag or branch that someone could move.
  Dependabot offers updates, and waits a week after a release before offering it.
- **Every package is an exact version from the npm registry with its checksum,** installed with
  `npm ci`, and no package's own install script is run.
- **Nothing that can publish runs anyone's code.** The release workflow builds and tests in a job
  with no rights. The jobs that make the GitHub release and publish to npm only take the finished
  files; they install nothing.
- **Publishing waits for the maintainer.** The job that publishes to npm runs in an environment
  that needs the maintainer's approval, and npm accepts a version only from that environment.
- **npm has no token to steal.** Publishing uses npm's trusted publishing, and each version carries
  a signed statement of the commit and workflow that built it (its provenance). Each GitHub release
  lists the SHA-256 of its files in `SHA256SUMS`.
- **The shared workflows keep your secrets away from other code.** The repo's token is not left on
  disk, a secret reaches only the one step that uses it, and the scripts they run come from the same
  commit as the workflow file.
- **The Apps Script takes PDFs only from your repo's own runs.** A pull request from a fork can
  upload a file with any name; the script leaves those alone.
- **The browser prints with its sandbox on,** so a hostile web page that breaks the browser still
  can't reach your files. That is so for Freehand's own Chromium and for your Chrome or Edge, which
  start with an empty profile, never yours. A clipped page can't ask for addresses on your own
  network, and a page being printed runs no script and can't send the browser anywhere else.
- **A repo can only send its own files, into your drive.** `paper.yml` can't name a file outside
  the repo or a folder outside the drive.
- **When Claude reads pages in a workflow,** it may write notes and run one of Freehand's scripts,
  which it cannot change first. It has no token for your repo or for Google.

## What you can do

- **Pin Freehand to a commit** in the small workflow files you copy. A tag names a release; the
  commit behind it is what can't change. This prints the commit for a release:

  ```sh
  git ls-remote https://github.com/savdevarney/freehand refs/tags/v0.10.1
  ```

  Then write it in place of the tag, in the `uses:` line and in `freehand-ref` or `version`:

  ```yaml
  uses: savdevarney/freehand/.github/workflows/send-to-paper.yml@<the 40 characters> # v0.10.1
  ```

- **Keep the repo that installs the script private.** It holds a sign-in to your Google account.
- **Give tokens the least they need:** a fine-grained GitHub token for one repo with Actions read
  and write, and keyless sign-in to Google where you can
  ([step up to the cloud](https://freehand.sh/docs/how-to/step-up-to-the-cloud/)).
- **In a public repo,** set Settings, Actions, General to require approval for workflow runs from
  all outside contributors.
- **A renderer of your own in `paper.yml` runs your repo's code.** The watcher runs one only for the
  repos you list under `run_renderers:` in `~/.freehand/config.yml`. Typing `freehand send` in a
  repo runs it, as `npm test` runs a repo's tests: read the `paper.yml` of a repo you didn't write
  first (`freehand send --plan` runs nothing).
- **If Chromium's sandbox can't start** (some Linux setups), Freehand says so and stops.
  `FREEHAND_CHROMIUM_SANDBOX=off` prints without it; then send only pages and files you trust.
