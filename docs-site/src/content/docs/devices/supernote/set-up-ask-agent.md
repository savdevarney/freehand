---
title: Set up Ask Agent
description: Install the Ask Agent plugin on a Supernote, give it a Claude API key, and ask Claude a question from the page.
sidebar:
  order: 8
---

Ask Agent is a Supernote plugin for asking Claude from the page. Lasso a question you wrote in a notebook or on a PDF, or select text in a PDF, and tap **✦ Ask**. A ✦ marks the spot, and the conversation, with Claude's reply streaming in, lives in the plugin. This guide takes you from nothing to a first question. It was written against a Supernote Nomad (A6 X2) in November 2026.

You need a Supernote and a Claude API key. The key goes straight from the device to Anthropic's API.

## 1. Install the plugin

1. Download `AskAgent.snplg` from the [latest Ask Agent release](https://github.com/savdevarney/freehand/releases).
2. Put it in the Supernote's `MyStyle` folder: with your cloud sync (`Supernote/MyStyle`, then sync) or a USB cable.
3. On the Supernote: **Settings, Apps, Plugins, Add Plugin**, and pick the file.
4. Open a notebook and tap **Ask Agent** (✦) in the toolbar. **Settings** shows its status.

Choose **Always allow** when it asks to read and write your notebooks. "This time only" lasts until the plugin closes, so it asks every time. Updating the plugin resets its permissions, network access included, so if a network call fails right after an update, allow it again.

## 2. Get a Claude API key

1. In the Claude Console, create a key. When it asks where your code runs, choose **Somewhere else**.
2. Name it for this device, for example `supernote`, so you can delete just this key later.
3. Set a spending limit if your workspace allows it: the key will live on a device.
4. Save it in your password manager. Don't write it on a notebook page.

## 3. Move the key onto the Supernote

A key is about 100 characters, which is hard to type on an e-ink keyboard. Instead, put it in a file named `claude-key.txt` in the Supernote's `Document/ask-agent` folder. The plugin copies it into its own private folder, deletes your copy, and reads the private one from then on.

**Do it before your next sync.** Every folder on the Supernote syncs to your cloud storage, so a key file left in `Document/ask-agent` is copied to the cloud. The most private way is **Browse & Access** over Wi-Fi, where the key never touches the cloud:

1. Copy the key from your password manager, and on a Mac save it to a temporary file:

   ```sh
   pbpaste > /tmp/claude-key.txt
   ```
2. On the Supernote, turn on **Browse & Access**. It shows an address such as `http://192.168.1.23:8089`.
3. Upload the file into `Document/ask-agent`, from a browser at `<address>/Document/ask-agent` (the **Upload** button), or from a terminal, using the address your Supernote shows:

   ```sh
   curl -F "file=@/tmp/claude-key.txt" -H "file-size: $(stat -f%z /tmp/claude-key.txt)" http://192.168.1.23:8089/Document/ask-agent
   ```
4. Delete the temporary file and turn **Browse & Access** off:

   ```sh
   rm /tmp/claude-key.txt
   ```
5. In Ask Agent (toolbar ✦), open **Settings** and tap, in order: **1. Read key file**, **2. Copy key privately**, **3. Delete key file**. The status then says "Claude API key: ready".

If it won't connect:

- **"Site can't be reached"** usually means the computer and the Supernote are on different networks. Compare the first three numbers of their addresses. Join both to the same network name, or to your phone's hotspot.
- **The page loads blank in Chrome.** Use Safari, or the `curl` command.
- **"Network request failed".** The Supernote turns Wi-Fi off after syncing. Turn it back on.
- **Other ways in:** a USB cable, or cloud sync once. With cloud sync, put the file in `Supernote/Document/ask-agent`, sync, tap **1. Read key file** and the two steps after it, then sync again and empty your cloud trash. The key sits in your cloud storage for a few minutes.

To test without a real key, type any short text as the key and tap **Test key**. It should return `HTTP 401`, which proves the keyboard, the network and the plugin's network permission all work.

## 4. Ask a question

- **In a notebook:** write your question, lasso it, open the lasso menu and tap **✦ Ask**.
- **In a PDF:** lasso what you wrote on the page and tap **✦ Ask** in the lasso menu, or select a passage and tap **✦ Ask** on the selection bar.

A ✦ is drawn on the page, and Ask Agent opens on the conversation. The reply streams in, and you can close the plugin and keep writing: the reply still arrives. **Tap the ✦ with a finger** to open its conversation again (this works only while the page isn't zoomed in). Ask Agent's home is the list of conversations, newest first.

What goes to Claude: a picture of what you lassoed, the whole page, and up to three pages either side; for a PDF, a picture of the page, a picture of what you've handwritten on it, and either the text you selected or where on the page you lassoed and the printed text near it. The PDF's page picture is the plain page: your highlight and handwriting aren't drawn on it, which is why they go as their own picture and words. Nothing else on the device is sent.

## 5. Optional: choose how to reach Claude

By default Ask Agent calls the Claude API with your key. You can point it at your own Claude agent instead. Put an `ask-agent.json` file in `Document/ask-agent` and tap **Load ask-agent.json** once. The IDs aren't secret, so the file can stay, and a change you sync applies by itself. **Use the Claude API** in Settings switches back.

**Claude API:** leave the file out for the default model, or name one:

```json
{ "model": "claude-opus-5-5" }
```

Each follow-up sends the whole conversation again, because the Messages API keeps no history. Ask Agent keeps it in a notebook it writes, `Note/Ask Agent/Claude conversations.note`, one page per turn. You can also put a `context.md` file in `Document/ask-agent` with anything you'd like every answer to know.

**Your Claude agent:** a Claude Managed Agent you set up in the Claude Console, with its own instructions, tools and memory. Use a key from the agent's workspace, plus its IDs:

```json
{ "agentId": "agent_…", "environmentId": "env_…", "memoryStoreIds": ["memstore_…"], "vaultIds": ["vlt_…"] }
```

`memoryStoreIds` and `vaultIds` are optional. Managed Agents is in beta, a session bills runtime on top of tokens (expect a few cents an ask), and a session keeps its history until you delete it. Deleting a conversation in the plugin also deletes the page pictures it was sent; a session deleted in the Console leaves its pictures under Files.

More on how it works, and what the Supernote SDK does on a real device, is in the [Ask Agent README](https://github.com/savdevarney/freehand/blob/main/ask-agent/README.md).
