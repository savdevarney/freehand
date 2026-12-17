---
title: Update or remove Freehand
description: Move to a newer release, or take Freehand off your computer, your drive and your Google account.
---

## Update

```sh
npm install -g @savdevarney/freehand
freehand --version
```

Installing again gets the newest release. Then two things, if you use them:

- **Your AI's skills** are links, so they usually move on by themselves. Run `freehand skills` again anyway: it adds any new skill.
- **The background watcher** runs the new release from its next check. If you installed Node somewhere new, or a tool your `then:` command needs, run `freehand watch --install` again so it has the new `PATH`.

Your config, your records and your marks are untouched by an update. What changed in each release is on the [releases page](https://github.com/savdevarney/freehand/releases).

The freehand script in your Google account and the Send to paper workflow name a release of their own. [Install the Apps Script](/docs/how-to/install-the-apps-script/#move-to-a-newer-release) says how to move them. Ask Agent updates like it was installed: put the new `AskAgent.snplg` on the device.

## Remove

Do these in order. Each one is safe to skip if you never set that part up.

1. **Stop the background watcher:**

   ```sh
   freehand watch --uninstall
   ```

2. **Remove the skill links** from your AI's skills folder. For Claude Code:

   ```sh
   find ~/.claude/skills -maxdepth 1 -type l -name 'freehand-*' -delete
   ```

   That deletes only links whose names start with `freehand-`. Look first with the same command without `-delete`.

3. **Remove the command:**

   ```sh
   npm uninstall -g @savdevarney/freehand
   ```

4. **Remove what Freehand keeps on your computer:** the folder `~/.freehand` (your config, what the watcher has seen, and backups of any notebook Freehand added a page to) and `~/.cache/freehand` (the ad blocker's lists). Keep `~/.freehand/backups` until you're sure every notebook opens on your device.

   The Chromium that `freehand init` downloaded is in `~/Library/Caches/ms-playwright`. Delete it unless another tool of yours uses Playwright.

5. **In your drive,** the folder `freehand` holds `settings.json` and the records of what was sent. The PDFs themselves are in your device's `Document` folders, with your marks beside them. All of these are ordinary files: keep them or delete them like any other.

6. **The freehand script,** if you installed it: open [script.google.com](https://script.google.com), open the project, and delete it from its **Overview** page (the bin icon). That stops its checks. Then remove its access at [myaccount.google.com/permissions](https://myaccount.google.com/permissions).

7. **In a repo:** delete `paper.yml`, the `freehand` folder (its note of what was sent, `freehand/paper.json`) and `.github/workflows/send-to-paper.yml`.

8. **Ask Agent:** remove it in **Settings**, **Apps**, **Plugins** on the Supernote, and revoke its API key in the [Claude Console](https://console.anthropic.com/settings/keys).
