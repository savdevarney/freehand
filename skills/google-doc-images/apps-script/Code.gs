/**
 * google-doc-images: place, replace and tag images in Google Docs, as you.
 *
 * Glue, not method. Images inserted through Google's APIs (or an AI's Google connectors) show as
 * broken boxes in the Docs editor, and the API can't insert a private image at all; images placed
 * by Apps Script running as you display normally. This script is the stopgap until Google fixes
 * that. Setup and request formats: ../README.md.
 *
 * An agent asks by dropping a JSON request into a Drive folder (the inbox). Every minute this
 * script does each waiting request as you and writes the answer beside it as <name>.done.json.
 * A request that already has an answer is never done twice. In a My Drive folder only a file's
 * owner can trash it, so the agent should write its requests and uploads as the same Google
 * account this script runs as: then this script trashes each request once answered, and each
 * upload once copied. Requests from another account stay until that account trashes them (the
 * agent, after reading the answer). Answers are trashed after a day. No web address and no
 * secret: only accounts you've shared the inbox with can write into it.
 *
 *   {"op":"create-doc","title":"...","folderId":"...","shareWith":"agent@example.com"}
 *       a blank Doc owned by you (Apps Script can't open Docs that began as an import)
 *   {"op":"place-images","docId":"...","images":{"four-steps":"<Drive file id>"}}
 *       each paragraph reading {{image:four-steps}} becomes that image, as wide as the text,
 *       tagged "four-steps" (its alt title) so it can be found again
 *   {"op":"replace-image","docId":"...","name":"four-steps","fileId":"<Drive file id>"}
 *   {"op":"replace-image","docId":"...","index":0,"name":"four-steps","fileId":"<Drive file id>"}
 *       swap an image in place, found by position (0 = first image) when given, else by its tag
 *   {"op":"tag-images","docId":"...","names":["four-steps","page-to-piece"]}
 *       tag existing images in order (images pasted by hand have no tags)
 *   {"op":"update-file","fileId":"<asset file>","fromFileId":"<new upload>"}
 *       write a new upload's contents over an existing file (an image's .svg or .png), keeping its
 *       ID and Drive history, then trash the upload if this account may (AI Drive connectors can
 *       create, not overwrite); the answer's uploadTrashed says whether it did
 */

// Your inbox, the Drive folder agents drop requests into, is the script property INBOX_FOLDER_ID
// (Project Settings, Script properties). Not a secret.
function inboxId_() {
  var id = PropertiesService.getScriptProperties().getProperty('INBOX_FOLDER_ID');
  if (!id) throw new Error('Set the script property INBOX_FOLDER_ID to your inbox folder (Project Settings, Script properties).');
  return id;
}
var ANSWERS_KEPT_MS = 24 * 60 * 60 * 1000; // answers older than a day are trashed

/** Run once: asks Google for permission and installs the every-minute check. */
function setup() {
  ScriptApp.getProjectTriggers()
    .filter(function (t) { return t.getHandlerFunction() === 'run'; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('run').timeBased().everyMinutes(1).create();
  run();
}

/** Do every waiting request, and clear old answers. Safe to run by hand. */
function run() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return; // a previous run is still working
  try {
    var folder = DriveApp.getFolderById(inboxId_());
    var files = folder.getFiles();
    var waiting = [], answered = {}, now = Date.now();
    while (files.hasNext()) {
      var f = files.next();
      var n = f.getName();
      if (/\.done\.json$/.test(n)) {
        answered[n] = true;
        if (now - f.getDateCreated().getTime() > ANSWERS_KEPT_MS) trashQuietly_(f);
      } else if (/\.json$/.test(n)) {
        waiting.push(f);
      }
    }
    waiting.forEach(function (file) {
      var name = file.getName();
      var answerName = name.replace(/\.json$/, '.done.json');
      if (answered[answerName]) { trashQuietly_(file); return; } // already done
      var answer;
      try {
        answer = handle_(JSON.parse(file.getBlob().getDataAsString()));
        answer.ok = true;
      } catch (e) {
        answer = { ok: false, error: String((e && e.message) || e) };
      }
      answer.request = name;
      answer.at = new Date().toISOString();
      folder.createFile(answerName, JSON.stringify(answer, null, 2), MimeType.PLAIN_TEXT);
      answered[answerName] = true;
      trashQuietly_(file); // works when the agent wrote the request as the same account this script runs as
      console.log(name + ': ' + (answer.ok ? 'done' : 'failed: ' + answer.error));
    });
  } finally {
    lock.releaseLock();
  }
}

function handle_(req) {
  if (req.op === 'create-doc') return createDoc_(req);
  if (req.op === 'place-images') return placeImages_(req);
  if (req.op === 'replace-image') return replaceImage_(req);
  if (req.op === 'tag-images') return tagImages_(req);
  if (req.op === 'update-file') return updateFile_(req);
  throw new Error('unknown op: ' + req.op);
}

function createDoc_(req) {
  var doc = DocumentApp.create(req.title || 'Untitled');
  var file = DriveApp.getFileById(doc.getId());
  if (req.folderId) file.moveTo(DriveApp.getFolderById(req.folderId));
  if (req.shareWith) file.addEditor(req.shareWith);
  return { docId: doc.getId(), url: doc.getUrl() };
}

function textWidth_(body) {
  return body.getPageWidth() - body.getMarginLeft() - body.getMarginRight();
}

function asContainer_(element) {
  return element.getType() === DocumentApp.ElementType.LIST_ITEM ? element.asListItem() : element.asParagraph();
}

/** Insert a Drive image into a paragraph at a child index, scaled to `width`, tagged with `name`,
 *  with `description` as its alt text (what a screen reader says). */
function insertImage_(paragraph, index, fileId, width, name, description) {
  var img = paragraph.insertInlineImage(index, DriveApp.getFileById(fileId).getBlob());
  var ratio = img.getHeight() / img.getWidth();
  img.setWidth(Math.round(width)).setHeight(Math.round(width * ratio));
  if (name) img.setAltTitle(name);
  if (description) img.setAltDescription(description);
  return img;
}

function placeImages_(req) {
  var body = DocumentApp.openById(req.docId).getBody();
  var width = textWidth_(body);
  var placed = [], missing = [];
  Object.keys(req.images || {}).forEach(function (name) {
    var found = body.findText(escapeRegex_('{{image:' + name + '}}'));
    if (!found) { missing.push(name); return; }
    var paragraph = asContainer_(found.getElement().getParent());
    paragraph.clear();
    insertImage_(paragraph, 0, req.images[name], width, name, (req.descriptions || {})[name]);
    placed.push(name);
  });
  return { placed: placed, missing: missing };
}

function replaceImage_(req) {
  var body = DocumentApp.openById(req.docId).getBody();
  var images = body.getImages();
  var old = req.index != null
    ? images[req.index]
    : images.filter(function (i) { return i.getAltTitle() === req.name; })[0];
  if (!old) throw new Error('no image ' + (req.index != null ? 'at position ' + req.index : 'tagged "' + req.name + '"'));
  var paragraph = asContainer_(old.getParent());
  var index = paragraph.getChildIndex(old);
  // A new image starts with no alt text: take the request's description, or keep the old one.
  insertImage_(paragraph, index, req.fileId, old.getWidth(), req.name || old.getAltTitle(),
    req.description || old.getAltDescription());
  old.removeFromParent();
  return { replaced: req.name || 'image ' + req.index };
}

function tagImages_(req) {
  var images = DocumentApp.openById(req.docId).getBody().getImages();
  var names = req.names || [];
  names.forEach(function (name, i) { if (images[i] && name) images[i].setAltTitle(name); });
  return { images: images.length, tagged: Math.min(names.length, images.length) };
}

function updateFile_(req) {
  var from = DriveApp.getFileById(req.fromFileId);
  Drive.Files.update({}, req.fileId, from.getBlob()); // advanced Drive service: replaces the contents in place
  // The update is done; a leftover upload is untidy, not a failure (another account's upload can't be trashed here).
  return { updated: req.fileId, uploadTrashed: trashQuietly_(from) };
}

/** Trash a file if this account may; true if it did. Only a file's owner can trash it in a My Drive folder. */
function trashQuietly_(file) {
  try { file.setTrashed(true); return true; } catch (e) { return false; }
}

function escapeRegex_(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
