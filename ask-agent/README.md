# Ask Agent

<picture><source media="(prefers-color-scheme: dark)" srcset="../brand/freehand-mark-small-dark.svg"><img src="../brand/freehand-mark-small.svg" alt="" width="20"></picture> Part of [Freehand](../README.md).

A Supernote plugin for asking Claude from the page. Lasso a question you wrote in a
notebook or on a PDF, or select text in a PDF, and tap **✦ Ask**. A ✦ marks the spot, and the
conversation lives in the plugin: the reply streams in, you can follow up, and a finger
tap on the ✦ brings the conversation back.

Setup, step by step: [docs/getting-started.md](docs/getting-started.md). What the
Supernote SDK does on a real device: [docs/device-notes.md](docs/device-notes.md).

## How it works

- **Ask from the page.** ✦ Ask in the lasso menu, in a notebook or on a PDF, or on the
  bar over text selected in a PDF.
- **One ✦ on the page.** A single pen stroke in the shape of a four-pointed star, drawn
  the same way on notebooks and PDFs (a PDF accepts strokes but not text or links). Its
  `userData` holds the conversation's id and where it is, so a finger tap finds it from
  the page itself, after a restart or a reinstall too. Taps only line up while the page
  isn't zoomed: the SDK reports screen positions and offers no way to read the zoom.
- **Conversations live in the plugin.** A list of every conversation, newest first;
  each one shows its turns, the reply being written, and a box for a follow-up.
- **Replies arrive in the background.** A network reply comes in while the plugin's
  screen is closed (timers pause, network callbacks don't), so you can keep writing.

## Two ways to reach Claude

Chosen in Settings with `Document/ask-agent/ask-agent.json`; the API key is loaded
separately from `claude-key.txt`.

| | Claude API | My Claude agent |
|---|---|---|
| Settings | key, optional `model` | key, `agentId`, `environmentId`, optional `vaultIds`, `memoryStoreIds` |
| Calls | `POST /v1/messages`, streamed | `POST /v1/sessions`, then events in and out, streamed |
| Where a conversation is kept | a notebook the plugin writes, `Note/Ask Agent/Claude conversations.note`, one page per turn | the agent's session; its metadata says which file and page it came from |
| A follow-up | sends the whole conversation again | another `user.message` in the same session |

About the agent path: Managed Agents is in beta; a session bills runtime on top of
tokens; and a session keeps its history until it's deleted.

**What goes to Claude:** the lassoed question as a picture, the whole page, and up to
three pages either side as context; for a PDF, a picture of the page, a picture of the
handwriting on it (from the PDF's `.mark` file, as the page picture shows neither ink nor
highlights), and either the selected text or where the lasso sits with the printed text
probably near it. With the Claude API, an optional
`Document/ask-agent/context.md` too.

## Layout

| Path | What it is |
|---|---|
| `src/domain/` | Pure rules: the ✦ shape, where it goes, its tag, conversations from sessions and events |
| `src/claude/` | Claude calls: `askClaude.ts` (Messages API), `askAgent.ts` and `conversationApi.ts` (Managed Agents), status lines |
| `src/app/` | Settings, the two backends, conversations in flight, the ✦ Ask buttons and ✦ taps |
| `src/supernote/` | The only code that touches `sn-plugin-lib` for asks: pages, pictures, the ✦, the conversations notebook |
| `src/ui/` | The screens, styled for e-ink |
| `index.js` | Entry point; stays JavaScript because the packaging script bundles `index.js` by name |

## Install

Download `AskAgent.snplg` from the newest Ask Agent release ([freehand.sh/ask-agent](https://freehand.sh/ask-agent) always points at it), put it in your Supernote's `MyStyle` folder, then **Settings → Apps → Plugins → Add Plugin**. The rest of the setup is in [docs/getting-started.md](docs/getting-started.md).

## Commands

```bash
npm test                 # unit tests
npx tsc --noEmit         # type check
npx eslint src           # lint
bash buildPlugin.sh      # package → build/outputs/AskAgent.snplg
```

To release, set `versionName` (and bump `versionCode`) in `PluginConfig.json` and `src/app/version.ts`, commit, then push a tag that matches: `git tag ask-agent-v<versionName> && git push origin ask-agent-v<versionName>`. GitHub builds the plugin and attaches it to a release. Then point the site at it: `npm run docs:generate` writes the new version into `site/_redirects` and `site/index.html` (`npm run check` fails until it has), and deploy the site.

Install with `npm ci`: `package-lock.json` pins the exact packages the plugin was tested with on a Supernote. Packaging needs only Node: the plugin has no native Android code, so the script
skips the Gradle build. Keep React Native at **0.79.2** and keep `pluginID` in
`PluginConfig.json` unchanged. The Supernote host requires that React Native version,
and a new `pluginID` would install as a different plugin.
