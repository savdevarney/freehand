# Getting started with Ask Agent

Ask Agent lets you ask Claude from the page: lasso a question you wrote in a notebook
or on a PDF, or select text in a PDF, and tap ✦ Ask. A ✦ marks the spot, and the conversation, with
Claude's reply streaming in, lives in the plugin.

How to install the plugin on a Supernote and give it a Claude API key, with the
snags we hit the first time and how to get past them. Tested on a Supernote Nomad
(A6 X2), November 2026.

## 1. Install the plugin

1. Copy `AskAgent.snplg` into the Supernote's `MyStyle` folder. Use your cloud
   sync (put it in `Supernote/MyStyle` and sync) or a USB cable.
2. On the Supernote: **Settings → Apps → Plugins → Add Plugin**, then pick the file.
3. Open a notebook and tap **Ask Agent** (✦) in the toolbar. **Settings** shows its status.

To update, add the new `.snplg` the same way. It replaces the old one because the
plugin ID stays the same.

**Gotchas**

- **Choose "Always allow"** when it asks to read and write your notebooks. "This
  time only" lasts until the plugin closes, so it asks again every time.
- **Updating resets permissions**, including network access. If a network call
  fails right after an update, open the plugin and allow network access again.

## 2. Get a Claude API key

1. In the Claude Console, create a key. When it asks where your code runs, choose
   **Somewhere else** ("Use an API key"). The Supernote isn't your own machine, a
   cloud or a CI pipeline.
2. Name it for this device, for example `supernote`, so you can delete just this
   key later.
3. Set a spending limit if your workspace allows it: the key will live on a device.
4. Save it in your password manager. Don't write it on a notebook page or
   photograph it.

## 3. Move the key onto the Supernote

Keys are about 100 characters, which is hard to type on an e-ink keyboard. Instead,
put the key in a file named `claude-key.txt` in the Supernote's `Document/ask-agent`
folder. The plugin copies it into its own private folder, deletes your copy, and
reads its private copy every time it starts.

**Upload the file, then load it straight away, before your next sync.** Every
folder on the Supernote syncs to your cloud storage, so a key file left there is
copied to the cloud at the next sync.

The most private way is **Browse & Access** over Wi-Fi: the key never touches the
cloud.

1. On your computer, copy the key from your password manager and save it to a
   temporary file (on a Mac, in Terminal):
   ```bash
   pbpaste > /tmp/claude-key.txt
   ```
2. On the Supernote, turn on **Browse & Access**. It shows an address such as
   `http://192.168.1.23:8089`.
3. Upload the file into `Document/ask-agent`, either from a browser at
   `<address>/Document/ask-agent` (the **Upload** button in the dark bar at the top),
   or from Terminal:
   ```bash
   curl -F "file=@/tmp/claude-key.txt" -H "file-size: $(stat -f%z /tmp/claude-key.txt)" http://192.168.1.23:8089/Document/ask-agent
   ```
   Use the address your Supernote shows.
4. Delete the temporary file and turn **Browse & Access** off:
   ```bash
   rm /tmp/claude-key.txt
   ```
5. In Ask Agent (toolbar ✦) → **Settings**, tap the key steps in order: **1. Read key file**,
   **2. Copy key privately**, **3. Delete key file**. The status then says
   "Claude API key: ready".

**Gotchas**

- **"Site can't be reached": the two devices are on different networks.** Compare
  the first three numbers of the addresses. If your computer is on `10.0.0.x` and
  the Supernote on `192.168.6.x`, they're on different routers. That happens with
  mesh systems or several routers in one house, even when both are "on the Wi-Fi".
  Fix: join both to the same network name, or both to your phone's hotspot.
- **The page loads blank in Chrome.** The Supernote's page fills itself in with a
  script that Chrome sometimes doesn't run on a local address. Use Safari, or the
  `curl` command above, which does what the Upload button does.
- **Wi-Fi turns itself off.** The Supernote switches Wi-Fi off after syncing or
  after a while. A network call then fails with "Network request failed". Turn
  Wi-Fi back on.
- **Testing without a real key:** typing any short text as the key and tapping
  **Test key** should return `HTTP 401`. That proves the keyboard, the network and
  the plugin's network permission all work.

Other ways in, if Browse & Access won't connect:

- **USB cable:** copy `claude-key.txt` into `Document/ask-agent`. Some Macs need a
  file-transfer app to see the Supernote.
- **Cloud sync, once:** put the file in `Supernote/Document/ask-agent`, sync, tap
  **1. Read key file** and the two steps after it, then sync again and empty your cloud trash. The key sits in
  your cloud storage for a few minutes.

## 4. Ask

**In a notebook:** write your question, lasso it, open the lasso menu and tap **✦ Ask**.
**In a PDF:** lasso what you wrote and tap **✦ Ask** in the lasso menu, or select a
passage and tap **✦ Ask** on the selection bar. Ask Agent asks for
any permission it's missing; choose **Always allow**.

- A **✦** is drawn on the page: under what you lassoed, or in the right margin beside
  a passage you selected in a PDF (the plugin learns what text you selected
  but not where it is, so the height is an estimate).
- Ask Agent opens on the conversation. The reply streams in, with a line saying what
  Claude is doing. You can close the plugin and keep writing; the reply still arrives.
- **Tap the ✦ with your finger** to open its conversation again. This works only while
  the page isn't zoomed in; otherwise use the list.
- Ask Agent's home is the **list of conversations**, newest first. Open one to read
  every turn, type a follow-up, or **Go to page**.

What goes to Claude: a picture of what you lassoed, the whole page, and up to three
pages either side as context; for a PDF, a picture of the page, a picture of what you've
handwritten on it, and either the text you selected or where you lassoed and the printed
text near it (the page picture is the plain PDF, without your highlight or ink). Nothing else on the device is sent.

**Optional: notes about you.** With the Claude API, put a `context.md` file in
`Document/ask-agent` with anything you'd like every answer to know. It's sent with
each question. (An agent has its own instructions and memory instead.)

## 5. Choose how to reach Claude

Settings → **Reaching Claude through** shows the current choice. Choose by putting an
`ask-agent.json` file in `Document/ask-agent` and tapping **Load ask-agent.json** once.
The IDs aren't secret, so the file can stay: each ask reads it again, so a change you
sync from Drive applies by itself. **Use the Claude API** switches back to the default.

**Claude API** (the default): your key and a model. Leave the file out for the default
model, or name one:

```json
{ "model": "claude-opus-5-5" }
```

The Messages API keeps no history, so Ask Agent keeps each conversation itself, in a
notebook it writes: `Note/Ask Agent/Claude conversations.note`, one page per turn. It
doubles as a paper archive. Every follow-up sends the whole conversation again.

**My Claude agent:** a Claude Managed Agent you set up in the Claude Console, with its
own instructions, tools and memory. Same key (from the agent's workspace), plus its IDs:

```json
{ "agentId": "agent_…", "environmentId": "env_…", "memoryStoreIds": ["memstore_…"], "vaultIds": ["vlt_…"] }
```

`memoryStoreIds` and `vaultIds` are optional. A vault holds credentials your agent's
tools use; the plugin passes only its ID, and the secret never leaves Anthropic. Each
conversation is one session of your agent, so the agent keeps the turns, and the list
of conversations is read from your agent's sessions. Good to know:

- Managed Agents is in **beta**.
- A session bills **runtime on top of tokens**: expect a few cents per ask.
- A session **keeps its history until you delete it**. Deleting a conversation in the plugin also deletes the page pictures it was sent; a session deleted in the Console leaves its pictures under Files.
