# Sending to a reMarkable, and fetching back

Written from the open clients' code; not yet tested on a reMarkable.

Two ways to put a PDF on a reMarkable, and to fetch a document back, with tests against fake servers.
Sending is wired in: `freehand send` and `freehand paper --place` use the cloud or the cable when
`settings.json` names a reMarkable (`cli/place.ts`: `sendRoute`, `openTablet`; `"remarkable": { "send":
"cloud" | "usb" }`, else the cloud once paired, else the cable), and `freehand remarkable pair` and
`status` (`cli/remarkable.ts`) pair and look. Fetching a document back isn't used by a command yet:
ink is read from the desktop app's folder.

| | USB web page (`usb.ts`) | The cloud (`cloud.ts`, `token.ts`) |
|---|---|---|
| Needs | A cable, and Settings > Storage > USB web interface switched on | Pairing once with a one-time code, and probably a Connect plan |
| Official? | The tablet's own feature; its routes are undocumented | No. A private protocol, reverse-engineered |
| Put a PDF on | Yes, at the top level only | Yes, into any folder |
| Make folders | No | Yes |
| Replace a PDF, keeping its ink | No | Yes, if the page count is the same (see below) |
| Keep a marked copy first | No | Yes (a copy of the whole document, ink included) |
| Fetch back | The `.rmdoc` (a zip with pages and ink) or the PDF drawn with ink | Every file of a document, ink (`.rm`) included; the source PDF without ink |

Both come with a `Store` for `src/place.ts`, so the placing rules (a proof is a new file, a copy
goes over its old one, a marked copy is kept first) apply the same way. Where the USB page can't
do what a rule needs, its Store throws an error that says what to use instead, and does nothing.
A Store's reads come from a listing taken when it is made, and its writes are held until
`flush()`, because the Store's calls are synchronous and the network's are not. The cloud Store
sends a whole batch in one swap of the root.

## USB

`new RemarkableUsb({ host })`, with `http://10.11.99.1` as the default. List with `list()`,
download with `downloadRmdoc(id)` and `downloadPdf(id)`, upload with `uploadPdf(bytes, "Name.pdf")`.
The upload is a multipart POST to `/upload`, and the document appears at the top level, named
from the file name. The tablet has to be on and unlocked, and the web interface switched on.

## Cloud

1. The person gets a one-time code at https://my.remarkable.com/device/desktop/connect.
2. `pair(code)` (token.ts) trades it for a device token and saves it in
   `~/.freehand/remarkable.json`, mode 0600. The token is a password for the whole account: it is
   never printed, logged or put in an error. `~/.rmapi` is never read.
3. `cloudFromPairing()` makes a client. It trades the device token for a short-lived user token
   as needed, and renews it on a 401.

How a write works: files are uploaded as blobs named by their sha256 (with a CRC32C header, which
the blob store wants), a document is an index of its files, and the root is an index of documents.
The root has a generation number and is accepted only if you send the one you read. Every write
goes through one function, `commit`, which reads the root, applies the change, sends the new root,
and on a conflict reads again and repeats, up to five times. A busy server (429, 5xx) is waited
for as long as `Retry-After` says.

## What is known and what is a guess

Taken from remarkable-mcp and rmapi, and so as reliable as they are: pairing, token renewal, the
root and its generation, content-addressed uploads, the four files of a new PDF document
(`.content`, `.metadata`, `.pagedata`, `.pdf`), folders, and the index formats (schema 3 for a
document, 4 for the root).

Not verified, and where to look first if something fails on a real tablet:

- Everything above, against a real account. Nothing here has run against reMarkable's servers.
- Replacing a PDF keeps the document's page ids, so ink should stay on its pages if the page count
  is the same. Whether the tablet then redraws the new PDF under the old ink is assumed. When the
  page count changes, ids are dropped or added at the end; for the newer `cPages` format, the
  position string given to an added page is a guess.
- Document indexes are written as schema 3 even if the document was made with a newer one.
- An account that has never synced may have no root (a 404): treated as empty.
- The cloud's blob host and the pairing host are the ones remarkable-mcp uses today; reMarkable
  has moved them before.
- Whether the cloud needs the Connect plan for these calls, and how the tablet treats
  documents it didn't import itself.
- The USB page's JSON field names (`VissibleName`, with the typo, `fileType`) are as the
  reference client reads them.

## Credits

Follows [remarkable-mcp](https://github.com/SamMorrowDrums/remarkable-mcp) by Sam Morrow (MIT),
whose `usb_web.py` and `sync.py` were read for the routes, the index formats and the upload
steps, and [rmapi](https://github.com/ddvk/rmapi) (ddvk's fork), whose protocol notes that
client was itself written from. No code was copied; the TypeScript is written fresh.
