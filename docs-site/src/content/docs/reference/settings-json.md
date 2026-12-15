---
title: settings.json
description: Every key in freehand/settings.json, the settings file in your Drive that the script, the skills and the commands read.
sidebar:
  order: 4
---

`freehand/settings.json` lives in your Google Drive, in a folder called `freehand`. It names your device and the folders that proofs, copies and records go into. The freehand script, the skills and the commands all read it.

:::note
This page is written by hand from [`skills/setup/check-settings.ts`](https://github.com/savdevarney/freehand/blob/main/skills/setup/check-settings.ts), the code that checks the file. Like [paper.yml](/docs/reference/paper-yml/), it isn't generated yet: that code checks the file by hand, so there's no schema to make a reference from.
:::

## Keys

| Key | Required | What it is |
|---|---|---|
| `freehand` | yes | The version of the settings format. Must be `1`. |
| `tablet` | yes | Your e-ink device: `supernote`, or `remarkable` (early, and untested on a tablet). |
| `timeZone` | no | A time zone name such as `Europe/Paris`. It dates what Freehand sends and records. The script defaults to UTC. |
| `proofs` | yes | The folder proofs go to. A [folder](#a-folder). |
| `copies` | yes | The default folder for reading copies. A folder. |
| `sent` | yes | Where records and snapshots go. A folder. |
| `documents` | no | The device's documents folder, which `copies` and `proofs` usually sit inside, and which `folder:` in `paper.yml` is relative to. A folder. |
| `inbox` | no | The script's inbox, where your AI leaves requests. A folder. |
| `notebooks` | no | The device's notebooks folder, for reading pages. A folder. |
| `remarkable` | no | For a reMarkable: how PDFs are sent to it. `{ "send": "cloud" }` or `{ "send": "usb" }`. Without it, the cloud once this computer is [paired](/docs/how-to/use-a-remarkable/), else the cable. |
| `pages` | no | Where reading notebook pages keeps its state and its notes: `{ "state": "<state folder>", "notes": "<where notes go>" }`. |
| `page` | no | Your usual page, in [page words](/docs/reference/page/): `"study left"`, `"large"`. The words stay on top of whatever preset a send picks. Default: `study`, with the notes margin on the right. |
| `presets` | no | Page presets of your own, by name: `{ "recipe": "article huge" }`. Each name is one lowercase word that isn't already a page word. |

## A folder

Each folder is an object with its path in Drive and its ID:

```json
{ "folder": "Supernote/Document/proofs", "folderId": "1aBcD…" }
```

The ID is the last part of the folder's web address. Each folder's ID must look like a Drive ID (letters, digits, `-` and `_`, 20 or more characters), and `proofs`, `copies` and `sent` must each be a different folder.

## Example

```json
{
  "freehand": 1,
  "tablet": "supernote",
  "timeZone": "America/New_York",
  "documents": { "folder": "Supernote/Document", "folderId": "<id>" },
  "proofs": { "folder": "Supernote/Document/proofs", "folderId": "<id>" },
  "copies": { "folder": "Supernote/Document/study", "folderId": "<id>" },
  "sent": { "folder": "freehand/sent", "folderId": "<id>" },
  "page": "study left",
  "presets": { "recipe": "article huge" }
}
```

## A reMarkable

A reMarkable is sent to directly, not through a synced drive, so its `settings.json` is a little different: each `folder` is a folder **on the tablet**, from its top (`Freehand/proofs` is `/Freehand/proofs` there), and `sent` is still a folder on your computer, under the folder Freehand keeps its records in. `freehand init --device remarkable` writes it. See [use a reMarkable](/docs/how-to/use-a-remarkable/).

## Check it

```sh
freehand check-settings settings.json
```

It prints `ok`, or one line for each problem, and exits 1 if there are any. Run it before the file goes into Drive, so a typo shows up here and not as a script error a minute later.

## Folder paths only

When you [start local](/docs/tutorials/first-proof/), `freehand init` writes a `settings.json` of folder paths only, with no IDs, because sending from your computer into the folders your sync app keeps on disk needs none. That file is for your computer. The freehand script needs the IDs, so for the script, use `freehand-setup` or fill them in and check the file with `freehand check-settings`.
