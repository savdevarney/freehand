# What the Supernote plugin SDK does on a real device

Findings from device probes run while building the plugin (the probe code isn't part
of the release) on a Supernote Nomad (A6 X2), `sn-plugin-lib` 0.1.65 and then 0.2.3, November 2026. Where something is not yet
confirmed, it says so.

## Building

- **React Native 0.79.2 exactly.** The plugin host requires that version.
- **`pluginID` never changes.** A new ID installs as a different plugin.
- **The package name must match `pluginKey`.** The packaging script names the bundle
  after `package.json`'s `name`, and the host looks it up by `pluginKey`.
- **No Java needed** for a plugin without native Android code: `bash buildPlugin.sh`
  skips the Gradle step and needs only Node. The script bundles `index.js` by name,
  so the entry point stays JavaScript.

## Calling the SDK

- **Use `sn-plugin-lib` later than 0.1.65.** The docs say up to 0.1.65 element
  positions are in the pen digitizer's grid (EMR), and from 0.2 in pixels of the page
  size `getPageSize` reports (1404 × 1872 on the Nomad). In practice a text box and a
  link landed in the same pixel positions under both versions.
- **Keep elements out of the top of the page.** A text box in the top ~110 pixels was
  in the file but not visible on the Nomad, apparently hidden under the device's top
  bar; a link just below it showed.

- **Most calls return `{success, result, error}`** typed as `Object`. Validate the
  result at the boundary (this project uses Zod in `src/supernote/`).
- **Pass the call as a function to your error wrapper, not the promise it returns.**
  If a native call throws as it starts, the error otherwise escapes without the
  step's name, and all you see is "undefined is not a function".
- **Pages are numbered from 0** in the SDK and from 1 on the device.

## What works

**The whole Ask Agent loop works on a Nomad (2026-11-29, version 0.5.2):** lasso a
handwritten question, tap Ask, and Claude's reply was on a new page 9 seconds later,
with a picture of the question, the reply text wrapping inside its box, and a link
back to the question.

| Element written by path (`PluginFileAPI.insertElements`) | Result |
|---|---|
| Text box (type 500) with a fixed-width `textRect` | Shows; long text wraps inside the rectangle |
| Link (type 600) to another page | Shows, underlined, and jumps |
| Picture (type 200) with `picturePath` and `rect` | Shows at the rectangle given |


| Capability | Calls | Notes |
|---|---|---|
| Read the open file and page | `getCurrentFilePath`, `getCurrentPageNum` | |
| Page size | `getPageSize` | 1404 × 1872 on the Nomad |
| Add a page with the same paper | `getNotePageTemplate`, `insertNotePage` | The template comes back as `{name: "style_5mm_dots"}` |
| Text box | `PluginNoteAPI.insertText` | Placed at the rectangle you give, on the current page |
| Link to another page | `PluginNoteAPI.insertTextLink` | `linkType` 0 jumps to a page in a notebook; others link to a notebook, a document, an image or a URL |
| Picture | `PluginNoteAPI.insertImage` | Lands on the current page at the top left |
| Keyword | `insertKeyWord`, `getKeyWords` | Shows on the device at once; in the file it can read as page 0 until the notebook is saved again |
| Save a page as an image | `generateNotePng` | Into the plugin's private folder |
| Read files | `fetch('file://…')` | Works for the plugin's own files and for files synced into `Document` |
| Copy into the private folder | `FileUtils.copyFile` | Confirmed (0.4.0) |
| Network | `fetch` | Needs `plugin.permission.INTERNET` in `PluginConfig.json` and granted at runtime; reached the Claude API in under 400 ms |
| Toolbar button state | `getButtonState`, `setButtonState` | |
| Pen-lift events | `registerEventListener('event_pen_up', …)` | Keep arriving after the plugin's screen closes |
| Lasso menu on a PDF | `registerButton(2, ['NOTE', 'DOC'], …)` | ✦ Ask shows when handwriting on a PDF is lassoed (0.10.2, 2026-12-16) |
| A PDF page's handwriting as a picture | `generateMarkThumbnails('<file>.pdf.mark', page, png, size)` | Only the ink, at the size asked for; confirmed on the device (0.10.2) |

- **Streaming (0.7.0, not yet confirmed on the device).** Hermes `fetch` returns the
  body only when it's complete, so live text goes through `XMLHttpRequest`, which reports
  the text received so far on each progress event (`src/net/stream.ts`). Managed Agents
  stream from `GET /v1/sessions/{id}/events/stream?event_deltas[]=agent.message`, opened
  before the question is sent; the answer still comes from the event history. If the
  stream won't open, the agent path polls and the direct path asks again unstreamed.
- **Updates on e-ink** are picked up once a second, not on every event.

## What doesn't, or needs care

- **A PDF's page picture has nothing you added.** `generateCurrentDocImage` with type 1
  is documented to keep highlights, but on the device the picture is the plain PDF page:
  no highlight and no handwriting (0.10.2). Ask Agent sends the handwriting as its own
  picture from the `.mark` file, and quotes the selected words instead of relying on the
  highlight. The page text (`getCurrentDocText`) has no positions, so where a lasso sits
  is described by how far down the page it is.
- **Text box, link and picture calls can land in the wrong notebook.**
  `PluginNoteAPI.insertText`, `insertTextLink` and `insertImage` take no notebook path;
  they act on the editor's "current" note and page number. On the device they wrote
  into a different notebook (the one open when the plugin first started) than the one
  `getCurrentFilePath` reported, at the probe notebook's page number. Checking the path
  beforehand is not enough. Prefer calls that take an explicit `notePath`, and verify
  the result in the file afterwards.
- **A lasso toolbar button without `editDataTypes` crashes the notebook** when you open
  the lasso menu (the three dots). Lasso buttons (type 2) must list the selection
  types they apply to (0 strokes, 1 title, 2 image, 3 text, 4 link, 5 shapes).
- **A native crash closes the plugin with no message.** Loading a key file
  (read, copy into the private folder, delete the original) closed the plugin in one
  step; it is being split up to find which call does it.
- **There is no way to start a sync** from a plugin.
- **Timers don't run reliably in the background.** A one-minute `setInterval` ticked
  3 times in 10 minutes while the screen was closed; pen-lift events kept coming. To
  do background work, piggyback on pen lifts.
- **`createNote` needs a real template file path.** A template name such as
  `style_blank` fails with "Background template file does not exist" (code 802).
- **Nothing stores a typed value.** There is no storage API, so to keep a setting
  such as an API key, copy a file into the private folder and read it at start.
- **A sticker you paste becomes ordinary ink**, so a plugin can't recognize it later.
  If the plugin needs a marker, it places one itself.
- **`FileUtils.listFiles` returns `{type, path}` objects** (type 0 = folder, 1 = file),
  not the `string[]` its TypeScript type says. Code that called `.split` on each entry
  failed with "undefined is not a function".
- **System templates are built-in resources, not files.** `getNoteSystemTemplates`
  returns entries with `hUri`/`vUri` such as `android.resource://…/drawable/style_white`,
  so there is no file path to give `createNote`.
- **No storage module is available** (no AsyncStorage, MMKV or similar), so a setting
  must be kept as a file in the plugin's private folder.
