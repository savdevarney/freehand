// freehand: built from script/main.ts and src/core.ts by `npm run build`. Don't edit this file:
// edit the source and rebuild. Paste it into the Apps Script editor as Code.gs, or push with clasp.

"use strict";
var Freehand = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target2, all) => {
    for (var name in all)
      __defProp(target2, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // script/main.ts
  var main_exports = {};
  __export(main_exports, {
    allowThisDoc: () => allowThisDoc,
    dispatchNow: () => dispatchNow,
    onDocsHomepage: () => onDocsHomepage,
    onFileScopeGranted: () => onFileScopeGranted,
    run: () => run,
    scanNow: () => scanNow,
    sendFromPanel: () => sendFromPanel,
    setup: () => setup,
    status: () => status
  });

  // src/devices/supernote/files.ts
  var MARK = /\.mark$/i;
  var supernoteFacts = {
    name: "supernote",
    page: { width: 6, height: 8 },
    // inches: 3:4, as e-ink devices are
    folders: { notebooks: "Supernote/Note", documents: "Supernote/Document" },
    inkFiles: (name) => {
      const n = name.toLowerCase();
      return (n.endsWith(".note") || n.endsWith(".mark")) && !n.includes("_conflict_");
    },
    marksFor: (pdfName2) => [`${pdfName2}.mark`],
    marksOf: (name) => MARK.test(name) ? name.replace(MARK, "") : null
  };

  // src/core.ts
  var PRESETS = {
    study: { about: "a wide margin for notes", use: "Reading something closely and writing notes beside it. The page when nothing else is said.", margin: true, room: false, size: "medium", spacing: "normal" },
    article: { about: "even margins, larger type", use: "Reading straight through: an article, a long read, a chapter.", margin: false, room: false, size: "large", spacing: "normal" },
    edit: { about: "a margin and double spacing", use: "Marking up a draft: room between the lines for changes, and a margin for the longer ones.", margin: true, room: false, size: "medium", spacing: "double" },
    worksheet: { about: "room under each section", use: "Writing under each heading: an agenda, a set of questions, prompts.", margin: false, room: true, size: "medium", spacing: "normal" },
    reference: { about: "small and tight", use: "Fitting more on a page: a reference sheet, a long document to skim.", margin: false, room: false, size: "small", spacing: "tight" }
  };
  var DEFAULT_PRESET = "study";
  var WORDS = {
    margin: { margin: true },
    "no-margin": { margin: false },
    room: { room: true },
    "no-room": { room: false },
    small: { size: "small" },
    medium: { size: "medium" },
    large: { size: "large" },
    huge: { size: "huge" },
    tight: { spacing: "tight" },
    normal: { spacing: "normal" },
    open: { spacing: "open" },
    double: { spacing: "double" },
    right: { hand: "right" },
    left: { hand: "left" }
  };
  var has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  var PAGE_WORDS = [...Object.keys(PRESETS), ...Object.keys(WORDS)];
  function readPage(words, own = {}, seen = []) {
    const spec = { set: {} };
    for (const raw of (words || "").toLowerCase().split(/[\s,]+/).filter(Boolean)) {
      const word = raw.replace(/-hand(ed)?$/, "");
      if (has(PRESETS, word)) spec.preset = word;
      else if (has(WORDS, word)) Object.assign(spec.set, WORDS[word]);
      else if (has(own, word) && !seen.includes(word)) {
        const inner = readPage(own[word], own, [...seen, word]);
        if (inner.preset) spec.preset = inner.preset;
        Object.assign(spec.set, inner.set);
      } else if (word !== "hand" && word !== "handed") {
        throw new Error(`page: no "${raw}". Use ${[...Object.keys(PRESETS), ...Object.keys(own)].join(", ")}, and any of ${Object.keys(WORDS).join(", ")}.`);
      }
    }
    return spec;
  }
  function resolvePage(layers) {
    let preset = DEFAULT_PRESET;
    for (const l of layers) if (l?.preset) preset = l.preset;
    const { about: _about, use: _use, ...base } = PRESETS[preset];
    const page = { ...base, hand: "right" };
    for (const l of layers) if (l) Object.assign(page, l.set);
    return page;
  }
  function pageWords(page) {
    const keys = ["margin", "room", "size", "spacing"];
    const differs = (name) => keys.filter((k) => PRESETS[name][k] !== page[k]);
    const far = (name) => differs(name).reduce((n, k) => n + (typeof page[k] === "boolean" ? 2 : 1), 0);
    const names = Object.keys(PRESETS);
    const nearest = names.reduce((best, name) => far(name) < far(best) ? name : best, names[0]);
    const words = [nearest];
    for (const k of differs(nearest)) words.push(typeof page[k] === "boolean" ? page[k] ? k : `no-${k}` : String(page[k]));
    if (page.hand === "left") words.push("left");
    return words.join(" ");
  }
  function checkPage(mode, page) {
    if (mode === "proof" && !page.margin && !page.room && page.spacing !== "double") {
      throw new Error("a proof needs somewhere to write your edits: a margin (study), double spacing (edit) or room under each section (worksheet)");
    }
  }
  var SCALE = { small: 0.87, medium: 1, large: 1.13, huge: 1.35 };
  var LINES = {
    tight: { css: 1.45, doc: 1.15 },
    normal: { css: 1.7, doc: 1.5 },
    open: { css: 2, doc: 1.8 },
    double: { css: 2.6, doc: 2.5 }
  };
  var SCREEN = supernoteFacts.page;
  var EDGE = 0.5;
  var NOTES_MARGIN = 1.4;
  var ROOM = 1.75;
  function pageLayout(page = resolvePage([]), screen = SCREEN) {
    const z = SCALE[page.size];
    const inch = (n) => Math.round(n / z * 1e3) / 1e3;
    const notes = page.margin ? NOTES_MARGIN : EDGE;
    return {
      width: inch(screen.width),
      height: inch(screen.height),
      margin: { top: inch(0.5), bottom: inch(0.65), right: inch(page.hand === "left" ? EDGE : notes), left: inch(page.hand === "left" ? notes : EDGE) },
      fontPt: 11.5,
      lineHeight: LINES[page.spacing].css,
      docLineSpacing: LINES[page.spacing].doc,
      room: page.room ? inch(ROOM) : 0
    };
  }
  var POINTS_PER_INCH = 72;
  function textWidthPt(page = pageLayout()) {
    return (page.width - page.margin.left - page.margin.right) * POINTS_PER_INCH;
  }
  function fileTitle(title) {
    const safe = title.replace(/[\\/\u0000-\u001f\u007f]+/g, "-").replace(/\s+/g, " ").replace(/^[.\s]+/, "").slice(0, 120).trim();
    return safe || "Untitled";
  }
  function recordName(title, mode, round, date) {
    return `${fileTitle(title)} (${mode} ${round}, ${date})`;
  }
  function pdfName(title, mode, round, _date) {
    return mode === "proof" ? `${fileTitle(title)} - proof ${round}.pdf` : `${fileTitle(title)}.pdf`;
  }
  var RECORD_NAME = /^(.*) \((proof|copy) (\d+), (\d{4}-\d{2}-\d{2})\)$/;
  function parseRecordName(base) {
    const m = RECORD_NAME.exec(base);
    if (!m) return null;
    return { title: m[1], mode: m[2] === "copy" ? "copy" : "proof", round: Number(m[3]), date: m[4] };
  }
  function newestRecordLike(base, existing) {
    const want = parseRecordName(base);
    if (!want) return null;
    let newest = null;
    for (const name of existing) {
      const r = parseRecordName(name);
      if (!r || r.mode !== want.mode || r.title !== want.title) continue;
      if (!newest || r.round > newest.round || r.round === newest.round && r.date > newest.date) newest = { ...r, name };
    }
    return newest?.name ?? null;
  }
  function nextRound(title, mode, existing) {
    let max = 0;
    for (const base of existing) {
      const p = parseRecordName(base);
      if (p && fileTitle(p.title) === fileTitle(title) && p.mode === mode) max = Math.max(max, p.round);
    }
    return max + 1;
  }
  function footerLabel(o) {
    return `${o.source} · ${o.mode} ${o.round} · ${o.date} · ${o.version}`;
  }
  var DONE_PAGE = {
    heading: "Done marking?",
    body: "When you have finished marking this proof, tick the box and sync. Until then nothing is applied, so you can mark it over as many sittings as you like.",
    box: "Done: apply this proof",
    hint: (source) => `Your edits go back into ${source}. A new round is a new proof.`
  };
  function cleanMarkdown(md) {
    return md.replace(/^---\n[\s\S]*?\n---\n/, "").replace(/^(#{1,6})[ \t]+\*\*(.+?)\*\*[ \t]*$/gm, "$1 $2");
  }
  function snapshot(md, tags) {
    let seen = 0;
    return cleanMarkdown(md).replace(/^\[[^\]]+\]:\s*<?data:[^\n]*$/gm, "").replace(/!\[[^\]]*\](\[[^\]]*\]|\([^)]*\))/g, () => {
      const tag = tags[seen] ?? String(seen + 1);
      seen++;
      return `{{image:${tag}}}`;
    }).replace(/\*\*(\{\{image:[^}]+\}\})\*\*/g, "$1").replace(/\n{3,}/g, "\n\n").trim() + "\n";
  }
  function buildRecord(o) {
    const name = recordName(o.title, o.mode, o.round, o.date);
    const record = {
      freehand: 1,
      name,
      pdf: pdfName(o.title, o.mode, o.round, o.date),
      mode: o.mode,
      round: o.round,
      date: o.date,
      sent_at: o.sentAt,
      title: o.title,
      source: o.source,
      version: o.version,
      pages: o.pages,
      done_page: o.mode === "proof" ? o.pages : null,
      images: o.images.length ? [...o.images] : null,
      snapshot: `${name}.md`,
      sha256: o.sha256,
      made_by: o.madeBy
    };
    if (o.pdfId) record.pdf_id = o.pdfId;
    if (o.page) record.page = pageWords(o.page);
    return record;
  }
  function countPdfPages(text) {
    const n = (text.match(/\/Type\s*\/Page(?![s\w])/g) || []).length;
    return n > 0 ? n : null;
  }
  var TAG_LINE = /^\s*freehand\s*:\s*(.*)$/i;
  function parseTag(description) {
    for (const line of (description || "").split("\n")) {
      const m = TAG_LINE.exec(line);
      if (!m) continue;
      let rest = m[1].trim();
      let error;
      const e = /(?:^|,)\s*error\s*:\s*/i.exec(rest);
      if (e) {
        error = rest.slice(e.index + e[0].length).trim();
        rest = rest.slice(0, e.index);
      }
      const parts = rest.split(",").map((s) => s.trim()).filter(Boolean);
      const head = /^(proof|copy)(?:\s+(\d+)\s+sent\s+(\d{4}-\d{2}-\d{2}))?$/i.exec(parts[0] || "");
      if (!head) return null;
      const mode = head[1].toLowerCase() === "copy" ? "copy" : "proof";
      const tag = { mode, requested: mode === "proof" && !head[2] };
      if (head[2]) tag.round = Number(head[2]);
      if (head[3]) tag.sent = head[3];
      for (const part of parts.slice(1)) {
        const folder = /^folder\s*:\s*(.+)$/i.exec(part);
        const page = /^page\s*:\s*(.+)$/i.exec(part);
        const updated = /^updated\s+(\S+)$/i.exec(part);
        if (folder) tag.folder = folder[1].trim().replace(/^\/+|\/+$/g, "");
        else if (page) tag.page = page[1].trim();
        else if (updated) tag.updated = updated[1];
      }
      if (error) tag.error = error;
      return tag;
    }
    return null;
  }
  function formatTag(tag) {
    let head = tag.mode;
    if (tag.mode === "proof" && !tag.requested && tag.round && tag.sent) head += ` ${tag.round} sent ${tag.sent}`;
    const parts = [head];
    if (tag.folder) parts.push(`folder: ${tag.folder}`);
    if (tag.page) parts.push(`page: ${tag.page}`);
    if (tag.updated) parts.push(`updated ${tag.updated}`);
    if (tag.error) parts.push(`error: ${tag.error}`);
    return `freehand: ${parts.join(", ")}`;
  }
  function withTag(description, tag) {
    const lines = (description || "").split("\n");
    const i = lines.findIndex((l) => TAG_LINE.test(l));
    if (i >= 0) lines[i] = formatTag(tag);
    else lines.push(formatTag(tag));
    return lines.join("\n").replace(/^\n+/, "");
  }
  function folderPath(folder) {
    return (folder || "").split("/").map((s) => s.trim()).filter(Boolean);
  }

  // src/watch.ts
  var LATE_SYNC_MS = 48 * 60 * 60 * 1e3;
  function wantedFile(name, exclude, device = supernoteFacts) {
    return device.inkFiles(name) && !exclude.includes(name.toLowerCase());
  }
  function nextStep(lastSeen, changes, now, quietMs, seen) {
    if (!lastSeen) {
      const from = new Date(now).toISOString();
      return { kind: "start", lastSeen: from, seen: recent({}, changes, from) };
    }
    const since = Date.parse(lastSeen);
    const counts = (c) => {
      const at = Date.parse(c.modifiedTime);
      if (at > since) return true;
      return seen !== void 0 && at > since - LATE_SYNC_MS && seen[c.name] !== c.modifiedTime;
    };
    const changed = changes.filter(counts);
    if (!changed.length) return { kind: "none" };
    const newestChange = latest(changed.map((c) => c.modifiedTime));
    const quietFor = now - Date.parse(newestChange);
    if (quietFor < quietMs) return { kind: "wait", changed, quietLeftMs: quietMs - quietFor };
    const newest = latest([newestChange, lastSeen]);
    return { kind: "run", changed, newest, seen: recent(seen ?? {}, changes, newest) };
  }
  function lookbackFrom(lastSeen, now) {
    return new Date((lastSeen ? Date.parse(lastSeen) : now) - LATE_SYNC_MS).toISOString();
  }
  function latest(times) {
    return times.reduce((a, b) => Date.parse(a) >= Date.parse(b) ? a : b);
  }
  function recent(seen, changes, lastSeen) {
    const from = Date.parse(lastSeen) - LATE_SYNC_MS;
    const next = {};
    for (const [name, at] of Object.entries(seen)) if (Date.parse(at) > from) next[name] = at;
    for (const c of changes) if (Date.parse(c.modifiedTime) > from) next[c.name] = c.modifiedTime;
    return next;
  }
  var ALIVE_FILE = "freehand-watcher.json";
  var ALIVE_EVERY_MS = 2 * 60 * 1e3;
  var ALIVE_FOR_MS = 10 * 60 * 1e3;
  function handedOff(alive, now, aliveForMs = ALIVE_FOR_MS) {
    if (!alive) return false;
    let at;
    try {
      at = JSON.parse(alive).at;
    } catch {
      return false;
    }
    if (typeof at !== "string" || Number.isNaN(Date.parse(at))) return false;
    const age = now - Date.parse(at);
    return age >= -6e4 && age < aliveForMs;
  }
  function changedText(changed) {
    const names = changed.map((c) => c.name);
    return `${names.length} file(s) changed on the e-ink device: ${names.join(", ")}`;
  }

  // script/watch.ts
  var DEFAULTS = {
    WORKFLOW: "supernote.yml",
    REF: "main",
    QUIET_MINUTES: "3",
    EXCLUDE: "",
    TARGET: "github"
  };
  function props() {
    return PropertiesService.getScriptProperties();
  }
  function setting(name) {
    const value = props().getProperty(name);
    return value && value.trim() ? value.trim() : DEFAULTS[name] || "";
  }
  function list(name) {
    return setting(name).split(",").map((s) => s.trim()).filter(Boolean);
  }
  function target() {
    return setting("TARGET").toLowerCase() === "url" ? "url" : "github";
  }
  function watcherConfigured() {
    if (!list("FOLDER_IDS").length) return false;
    return target() === "url" ? Boolean(setting("WATCH_URL")) : Boolean(props().getProperty("GITHUB_TOKEN") && props().getProperty("GITHUB_REPO"));
  }
  function watchTablet(computerIsWatching2 = () => false) {
    if (!watcherConfigured()) return;
    const last = props().getProperty("LAST_SEEN");
    const now = Date.now();
    const step = nextStep(last, changedFiles(lookbackFrom(last, now)), now, Number(setting("QUIET_MINUTES")) * 6e4, savedSeen());
    if (step.kind === "none") return;
    if (step.kind === "start") {
      remember(step.lastSeen, step.seen);
      console.log("watcher: first check, watching from now.");
      return;
    }
    if (step.kind === "wait") {
      console.log(`watcher: ${step.changed.length} file(s) changed; waiting for Drive to be quiet for ${setting("QUIET_MINUTES")} minutes.`);
      return;
    }
    if (computerIsWatching2()) {
      remember(step.newest, step.seen);
      console.log(`watcher: ${step.changed.length} changed file(s) left to the watcher on your computer (its ${ALIVE_FILE} is fresh).`);
      return;
    }
    dispatch(step.changed);
    remember(step.newest, step.seen);
    console.log(`watcher: started the reading for ${step.changed.length} changed file(s): ${step.changed.map((f) => f.name).join(", ")}`);
  }
  function savedSeen() {
    const saved = props().getProperty("SEEN");
    if (!saved) return void 0;
    try {
      return JSON.parse(saved);
    } catch {
      return void 0;
    }
  }
  function remember(lastSeen, seen) {
    props().setProperty("SEEN", JSON.stringify(seen));
    props().setProperty("LAST_SEEN", lastSeen);
  }
  function changedFiles(since) {
    const drive = Drive;
    if (!drive) throw new Error("Turn on the Drive advanced service.");
    const exclude = list("EXCLUDE").map((n) => n.toLowerCase());
    const found = [];
    for (const folder of list("FOLDER_IDS")) {
      let pageToken;
      do {
        const page = drive.Files.list({
          q: `'${folder}' in parents and trashed = false and modifiedTime > '${since}'`,
          fields: "nextPageToken, files(name, modifiedTime)",
          pageSize: 100,
          pageToken,
          supportsAllDrives: true,
          includeItemsFromAllDrives: true
        });
        for (const f of page.files || []) {
          if (f.name && f.modifiedTime && wantedFile(f.name, exclude)) found.push({ name: f.name, modifiedTime: f.modifiedTime });
        }
        pageToken = page.nextPageToken || void 0;
      } while (pageToken);
    }
    return found;
  }
  function dispatch(changed = []) {
    if (target() === "url") return post(changed);
    const repo = setting("GITHUB_REPO");
    const missing = ["GITHUB_TOKEN", "GITHUB_REPO"].filter((k) => !setting(k));
    if (missing.length) throw new Error(`Set the script property ${missing.join(" and ")} first (Project Settings, Script properties).`);
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(`GITHUB_REPO should be owner/name, like me/memory, not "${repo}".`);
    const url = `https://api.github.com/repos/${repo}/actions/workflows/${encodeURIComponent(setting("WORKFLOW"))}/dispatches`;
    const res = UrlFetchApp.fetch(url, {
      method: "post",
      contentType: "application/json",
      headers: {
        Authorization: `Bearer ${props().getProperty("GITHUB_TOKEN")}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28"
      },
      payload: JSON.stringify({ ref: setting("REF") }),
      muteHttpExceptions: true
    });
    const code = res.getResponseCode();
    if (code === 404) {
      throw new Error(`GitHub can't find the workflow ${setting("WORKFLOW")} in ${repo} with this token (404). Check GITHUB_REPO (owner/name), WORKFLOW, and that the token was made for that repository.`);
    }
    if (code === 401) throw new Error("GitHub says the token is wrong or expired (401). Paste GITHUB_TOKEN again, whole.");
    if (code !== 204) throw new Error(`GitHub answered ${code}: ${String(res.getContentText()).slice(0, 200)}`);
  }
  function post(changed) {
    const url = setting("WATCH_URL");
    if (!/^https:\/\//.test(url)) throw new Error(`Set the script property WATCH_URL to an https:// address first, not "${url}".`);
    let extra = {};
    if (setting("WATCH_HEADERS")) {
      try {
        extra = JSON.parse(setting("WATCH_HEADERS"));
      } catch {
        throw new Error('WATCH_HEADERS should be a JSON object, like {"x-api-version": "1"}.');
      }
    }
    const token = props().getProperty("WATCH_TOKEN");
    const res = UrlFetchApp.fetch(url, {
      method: "post",
      contentType: "application/json",
      headers: { ...extra, ...token ? { Authorization: `Bearer ${token}` } : {} },
      payload: JSON.stringify({ text: changedText(changed), changed: changed.map((c) => c.name) }),
      muteHttpExceptions: true
    });
    const code = res.getResponseCode();
    if (code < 200 || code >= 300) throw new Error(`WATCH_URL answered ${code}: ${String(res.getContentText()).slice(0, 200)}`);
  }
  function watcherStatus() {
    return {
      configured: watcherConfigured(),
      target: target(),
      url: setting("WATCH_URL").replace(/[?#].*$/, ""),
      // never a query string: it may hold a key
      repo: setting("GITHUB_REPO"),
      workflow: setting("WORKFLOW"),
      ref: setting("REF"),
      folders: list("FOLDER_IDS").map((id) => {
        try {
          return DriveApp.getFolderById(id).getName();
        } catch {
          return `${id}: no access from this account`;
        }
      }),
      quietMinutes: setting("QUIET_MINUTES"),
      exclude: list("EXCLUDE"),
      lastSeen: props().getProperty("LAST_SEEN"),
      tokenSet: Boolean(props().getProperty(target() === "url" ? "WATCH_TOKEN" : "GITHUB_TOKEN"))
    };
  }

  // src/place.ts
  function placeEntry(store, e, pdf, roots, stamp, last, ours, marksFor) {
    const same = () => !!e.fingerprint && last() === e.fingerprint;
    if (!/\.pdf$/i.test(e.name) || e.name.includes("/")) throw new Error(`not a PDF name: ${e.name}`);
    if (e.under.some((p) => !p || p === "." || p === ".." || p.includes("/"))) throw new Error(`not a folder path: ${e.under.join("/")}`);
    const id = e.folder.id || e.folder.setting && roots[e.folder.setting];
    if (!id) throw new Error(`no folder for ${e.path}: the entry has no folder ID and no setting`);
    let folder = store.folder(id);
    for (const name2 of e.under) folder = store.child(folder, name2);
    if (e.mode === "proof") {
      const sent = store.file(folder, e.name);
      if (sent) return { fileId: store.idOf(sent), already: true };
      if (same()) return { fileId: "", unchanged: true };
      return { fileId: store.create(folder, e.name, pdf), created: true };
    }
    if (e.mode !== "copy") throw new Error(`unknown mode: ${String(e.mode)}`);
    const base = e.name.replace(/\.pdf$/i, "");
    let [name, old] = [e.name, store.file(folder, e.name)];
    for (let n = 2; old && !ours(store.idOf(old)); n++) {
      if (n > 100) throw new Error(`${e.name} and ${base} (2..100).pdf are all taken by files Freehand didn't place`);
      name = `${base} (${n}).pdf`;
      old = store.file(folder, name);
    }
    const renamed = name === e.name ? {} : { renamed: name };
    if (!old) return { fileId: store.create(folder, name, pdf), created: true, ...renamed };
    if (same()) return { fileId: store.idOf(old), unchanged: true, ...renamed };
    const kept = keepMarked(store, folder, old, name, roots, stamp, marksFor);
    return { fileId: store.replace(old, pdf), kept, ...renamed };
  }
  function keepMarked(store, folder, pdf, name, roots, stamp, marksFor) {
    const marks = marksFor(name).flatMap((file) => {
      const found = store.file(folder, file);
      return found ? [{ file, found }] : [];
    });
    if (!marks.length) return false;
    const base = name.replace(/\.pdf$/i, "");
    const home = store.child(store.folder(roots.kept), base);
    for (let n = 1; n <= 100; n++) {
      const at = n > 1 ? `${stamp} (${n})` : stamp;
      const dest = store.child(home, at);
      if (store.file(dest, name)) continue;
      store.copy(pdf, dest, name);
      for (const { file, found } of marks) store.copy(found, dest, file);
      return `kept/${base}/${at}`;
    }
    throw new Error(`too many copies of ${name} kept in the same second`);
  }

  // script/paper.ts
  var BUDGET_MS = 4 * 60 * 1e3;
  var API = "https://api.github.com";
  function props2() {
    return PropertiesService.getScriptProperties();
  }
  function paperRepos() {
    const found = /* @__PURE__ */ new Set();
    const add = (r) => {
      const t = String(r ?? "").trim();
      if (/^[\w.-]+\/[\w.-]+$/.test(t)) found.add(t);
    };
    const folderId = props2().getProperty("FREEHAND_FOLDER_ID");
    if (folderId) {
      try {
        const file = firstLive(DriveApp.getFolderById(folderId).getFilesByName("repos.json"));
        if (file) (JSON.parse(file.getBlob().getDataAsString()).repos || []).forEach(add);
      } catch (e) {
        console.log(`paper: repos.json: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    ;
    (props2().getProperty("GITHUB_REPOS") || "").split(",").forEach(add);
    add(props2().getProperty("GITHUB_REPO"));
    return [...found];
  }
  function tokenFor(repo) {
    const owner = repo.split("/")[0].toUpperCase().replace(/[^A-Z0-9]/g, "_");
    return (props2().getProperty(`GITHUB_TOKEN_${owner}`) || props2().getProperty("GITHUB_TOKEN") || "").trim();
  }
  function paperConfigured() {
    return paperRepos().some((r) => Boolean(tokenFor(r)));
  }
  function github(repo, path, method = "get", redirects = true) {
    return UrlFetchApp.fetch(`${API}/repos/${repo}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${tokenFor(repo)}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28"
      },
      followRedirects: redirects,
      muteHttpExceptions: true
    });
  }
  var PAPER_ARTIFACT = /^paper-[0-9a-f]{7,40}(-\d+)?-\d+$/;
  function fromOwnRepo(a) {
    const run2 = a.workflow_run;
    return !!run2 && typeof run2.repository_id === "number" && run2.repository_id === run2.head_repository_id;
  }
  function waiting(repo) {
    const res = github(repo, "/actions/artifacts?per_page=100");
    if (res.getResponseCode() !== 200) throw new Error(`listing artifacts: GitHub says ${res.getResponseCode()} (check the token can see ${repo}, with Actions read)`);
    const all = JSON.parse(res.getContentText()).artifacts || [];
    const ours = all.filter((a) => PAPER_ARTIFACT.test(a.name) && !a.expired);
    for (const a of ours.filter((x) => !fromOwnRepo(x))) console.log(`paper: left ${a.name} alone (${repo}): a pull request from a fork made it, not the repo itself`);
    return ours.filter(fromOwnRepo).sort((a, b) => a.created_at.localeCompare(b.created_at) || a.name.localeCompare(b.name));
  }
  function download(repo, a) {
    const res = github(repo, `/actions/artifacts/${a.id}/zip`, "get", false);
    if (res.getResponseCode() !== 302) throw new Error(`downloading ${a.name}: GitHub says ${res.getResponseCode()}`);
    const headers = res.getAllHeaders();
    const location = headers.Location || headers.location;
    const zip = UrlFetchApp.fetch(location, { muteHttpExceptions: true });
    if (zip.getResponseCode() !== 200) throw new Error(`downloading ${a.name}: storage says ${zip.getResponseCode()}`);
    return Utilities.unzip(zip.getBlob().setContentType("application/zip"));
  }
  function pullPaper(folders, started = Date.now()) {
    const placed = [];
    for (const repo of paperRepos()) {
      if (!tokenFor(repo)) continue;
      if (Date.now() - started > BUDGET_MS) break;
      try {
        pullRepo(repo, folders, started, placed);
      } catch (e) {
        console.log(`paper: ${e instanceof Error ? e.message : String(e)} (${repo})`);
      }
    }
    return placed;
  }
  function pullRepo(repo, folders, started, placed) {
    for (const a of waiting(repo)) {
      if (Date.now() - started > BUDGET_MS) return;
      const key = `PAPER_${a.id}`;
      const done = JSON.parse(props2().getProperty(key) || "[]");
      const files = {};
      for (const b of download(repo, a)) files[(b.getName() || "").split("/").pop() || ""] = b;
      if (!files["paper-batch.json"]) throw new Error(`${a.name} has no paper-batch.json`);
      const batch = JSON.parse(files["paper-batch.json"].getDataAsString());
      const record = [];
      for (const e of batch.entries) {
        if (done.includes(e.file)) continue;
        if (Date.now() - started > BUDGET_MS) return;
        const pdf = files[e.file];
        if (!pdf) throw new Error(`${a.name}: ${e.file} is missing`);
        const result = placeEntry2(e, pdf.setName(e.name).setContentType("application/pdf"), folders);
        if (!result.unchanged && e.record && e.snapshot && e.record_name) fileRecord(e, files, folders.sent, String(result.fileId), !!result.already);
        done.push(e.file);
        props2().setProperty(key, JSON.stringify(done));
        record.push({ source: e.source, mode: e.mode, path: e.path, commit: e.commit, ...result });
        placed.push(e.path);
      }
      const date = Utilities.formatDate(/* @__PURE__ */ new Date(), folders.timeZone || Session.getScriptTimeZone(), "yyyy-MM-dd");
      DriveApp.getFolderById(folders.sent).createFile(
        `${repo.split("/")[1]} ${a.name} (placed ${date}).json`,
        JSON.stringify({ repo, artifact: a.name, commit: batch.commit, placed: (/* @__PURE__ */ new Date()).toISOString(), entries: record }, null, 2) + "\n",
        "application/json"
      );
      const del = github(repo, `/actions/artifacts/${a.id}`, "delete");
      if (del.getResponseCode() !== 204 && del.getResponseCode() !== 404) {
        throw new Error(`placed ${a.name} but GitHub would not delete it (${del.getResponseCode()}): the token needs Actions read and write`);
      }
      props2().deleteProperty(key);
      console.log(`paper: placed ${a.name} from ${repo} (${record.length} PDFs)`);
    }
  }
  function paperStatus() {
    return paperRepos().map((repo) => {
      const owner = repo.split("/")[0];
      if (!tokenFor(repo)) return { repo, ok: false, token: false, error: `no token for ${owner}: set GITHUB_TOKEN_${owner.toUpperCase().replace(/[^A-Z0-9]/g, "_")}` };
      try {
        return { repo, ok: true, token: true, waiting: waiting(repo).length };
      } catch (e) {
        return { repo, ok: false, token: true, error: e instanceof Error ? e.message : String(e) };
      }
    });
  }
  function driveStore() {
    return {
      folder: (id) => DriveApp.getFolderById(id),
      child: (folder, name) => firstLive(folder.getFoldersByName(name)) || folder.createFolder(name),
      file: (folder, name) => firstLive(folder.getFilesByName(name)),
      idOf: (file) => file.getId(),
      create: (folder, name, pdf) => folder.createFile(pdf.setName(name)).getId(),
      replace: (file, pdf) => {
        if (!Drive) throw new Error("Turn on the Drive advanced service (Services, +, Drive API).");
        Drive.Files.update({}, file.getId(), pdf);
        return file.getId();
      },
      copy: (file, to, name) => {
        file.makeCopy(name, to);
      }
    };
  }
  function placeEntry2(e, pdf, folders) {
    const store = driveStore();
    const kept = { get id() {
      return store.child(DriveApp.getFolderById(props2().getProperty("FREEHAND_FOLDER_ID") || ""), "kept").getId();
    } };
    const stamp = Utilities.formatDate(/* @__PURE__ */ new Date(), folders.timeZone || Session.getScriptTimeZone(), "yyyy-MM-dd'T'HHmmss");
    const roots = { documents: folders.documents, copies: folders.copies, proofs: folders.proofs, get kept() {
      return kept.id;
    } };
    const placed = placeEntry(
      store,
      e,
      pdf,
      roots,
      stamp,
      () => e.record_name ? lastFingerprint(folders.sent, e.record_name) : null,
      (id) => e.record_name ? placedByUs(folders.sent, e.record_name, id) : false,
      supernoteFacts.marksFor
    );
    return placed.kept ? { ...placed, kept: `freehand/${placed.kept}` } : placed;
  }
  function fileRecord(e, files, sentId, pdfId, already = false) {
    const rec = files[e.record];
    const snap = files[e.snapshot];
    if (!rec || !snap) throw new Error(`${e.file}: its record or snapshot is missing`);
    if (e.record_name.includes("/")) throw new Error(`not a record name: ${e.record_name}`);
    const sent = DriveApp.getFolderById(sentId);
    if (already && firstLive(sent.getFilesByName(`${e.record_name}.json`))) return;
    const record = { ...JSON.parse(rec.getDataAsString()), pdf_id: pdfId, ...e.fingerprint ? { fingerprint: e.fingerprint } : {} };
    sent.createFile(`${e.record_name}.json`, JSON.stringify(record, null, 2) + "\n", "application/json");
    sent.createFile(`${e.record_name}.md`, snap.getDataAsString(), "text/markdown");
  }
  function placedByUs(sentId, recordName2, fileId) {
    const want = parseRecordName(recordName2);
    if (!want) return false;
    const found = DriveApp.getFolderById(sentId).searchFiles(`title contains '${want.title.replace(/[\\']/g, "\\$&")}' and trashed = false`);
    while (found.hasNext()) {
      const f = found.next();
      if (!f.getName().endsWith(".json")) continue;
      try {
        if (JSON.parse(f.getBlob().getDataAsString()).pdf_id === fileId) return true;
      } catch {
      }
    }
    return false;
  }
  function lastFingerprint(sentId, recordName2) {
    const want = parseRecordName(recordName2);
    if (!want) return null;
    const byName = {};
    const found = DriveApp.getFolderById(sentId).searchFiles(`title contains '${want.title.replace(/[\\']/g, "\\$&")}' and trashed = false`);
    while (found.hasNext()) {
      const f = found.next();
      const name = f.getName();
      if (name.endsWith(".json")) byName[name.slice(0, -5)] = f;
    }
    const newest = newestRecordLike(recordName2, Object.keys(byName));
    if (!newest) return null;
    try {
      const fp = JSON.parse(byName[newest].getBlob().getDataAsString()).fingerprint;
      return typeof fp === "string" ? fp : null;
    } catch {
      return null;
    }
  }
  function firstLive(it) {
    while (it.hasNext()) {
      const x = it.next();
      if (!x.isTrashed()) return x;
    }
    return null;
  }

  // script/panel.ts
  function panelSettings() {
    const id = PropertiesService.getScriptProperties().getProperty("FREEHAND_FOLDER_ID") || "";
    const file = firstLive(DriveApp.getFolderById(id).getFilesByName("settings.json"));
    if (!file) throw new Error("No settings.json in the freehand folder.");
    return JSON.parse(file.getBlob().getDataAsString());
  }
  function panelInbox(s) {
    if (s.inbox) return DriveApp.getFolderById(s.inbox.folderId);
    const parent = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty("FREEHAND_FOLDER_ID") || "");
    return firstLive(parent.getFoldersByName("inbox")) || parent.createFolder("inbox");
  }
  function tabletFolders(s) {
    if (!s.documents) return [];
    const out = [];
    const top = DriveApp.getFolderById(s.documents.folderId).getFolders();
    while (top.hasNext()) {
      const f = top.next();
      const name = f.getName();
      if (name === "proofs") continue;
      out.push(name);
      const inner = f.getFolders();
      while (inner.hasNext()) out.push(`${name}/${inner.next().getName()}`);
    }
    return out.sort();
  }
  function lastSent(s, title) {
    const out = {};
    let proofRound = 0, copyRound = 0;
    const files = DriveApp.getFolderById(s.sent.folderId).getFiles();
    while (files.hasNext()) {
      const n = files.next().getName();
      if (!n.endsWith(".json") || n.endsWith(".applied.json")) continue;
      const p = parseRecordName(n.slice(0, -".json".length));
      if (!p || p.title !== title) continue;
      if (p.mode === "proof" && p.round > proofRound) {
        proofRound = p.round;
        out.proof = `proof ${p.round}, ${p.date}`;
      }
      if (p.mode === "copy" && p.round > copyRound) {
        copyRound = p.round;
        out.copy = `copy ${p.round}, ${p.date}`;
      }
    }
    return out;
  }
  function pagePicker(s, mode, tag) {
    const own = s.presets || {};
    const usual = readPage(s.page, own);
    const current = tag && tag.mode === mode ? tag.page || "" : "";
    const picker = CardService.newSelectionInput().setType(CardService.SelectionInputType.DROPDOWN).setFieldName(`${mode}Page`).setTitle("Page");
    let usualWords = "";
    try {
      const page = resolvePage([usual]);
      checkPage(mode, page);
      usualWords = pageWords(page);
    } catch {
    }
    if (usualWords) picker.addItem(`Your usual page (${usualWords})`, "", !current);
    const names = [...Object.keys(PRESETS).map((name) => [name, `${name}: ${PRESETS[name].about}`]), ...Object.keys(own).map((name) => [name, `${name}: ${own[name]}`])];
    let listed = !current;
    for (const [name, label] of names) {
      try {
        checkPage(mode, resolvePage([usual, readPage(name, own)]));
      } catch {
        continue;
      }
      picker.addItem(label, name, name === current);
      if (name === current) listed = true;
    }
    if (!listed) picker.addItem(current, current, true);
    return picker;
  }
  function card(e, notice) {
    const header = CardService.newCardHeader().setTitle("Freehand").setSubtitle("Pen first: send this Doc to your e-ink device");
    const builder = CardService.newCardBuilder().setHeader(header);
    const doc = e.docs;
    if (!doc || !doc.id) {
      builder.addSection(CardService.newCardSection().addWidget(CardService.newTextParagraph().setText("Freehand needs your OK to read this Doc.")).addWidget(CardService.newButtonSet().addButton(CardService.newTextButton().setText("Allow for this Doc").setOnClickAction(CardService.newAction().setFunctionName("allowThisDoc")))));
      return builder.build();
    }
    const s = panelSettings();
    const file = DriveApp.getFileById(doc.id);
    const tag = parseTag(file.getDescription());
    const sent = lastSent(s, file.getName());
    const status2 = CardService.newCardSection().setHeader("This Doc");
    if (notice) status2.addWidget(CardService.newTextParagraph().setText(`<b>${notice}</b>`));
    status2.addWidget(CardService.newDecoratedText().setTopLabel("Tag").setText(tag ? withTag("", tag) : "none yet").setWrapText(true));
    status2.addWidget(CardService.newDecoratedText().setTopLabel("Last sent").setText([sent.proof, sent.copy].filter(Boolean).join(" · ") || "never").setWrapText(true));
    builder.addSection(status2);
    const sendProof = CardService.newAction().setFunctionName("sendFromPanel").setParameters({ docId: doc.id, mode: "proof" });
    builder.addSection(CardService.newCardSection().setHeader("Proof").addWidget(CardService.newTextParagraph().setText("A round of edits: mark it up, tick Done, and your edits come back into this Doc.")).addWidget(pagePicker(s, "proof", tag)).addWidget(CardService.newButtonSet().addButton(CardService.newTextButton().setText("Send as a proof").setTextButtonStyle(CardService.TextButtonStyle.FILLED).setOnClickAction(sendProof))));
    const folders = CardService.newSelectionInput().setType(CardService.SelectionInputType.DROPDOWN).setFieldName("folder").setTitle("Folder on the e-ink device");
    const current = tag?.folder || "";
    for (const f of tabletFolders(s)) folders.addItem(f, f, f === current);
    const sendCopy = CardService.newAction().setFunctionName("sendFromPanel").setParameters({ docId: doc.id, mode: "copy" });
    builder.addSection(CardService.newCardSection().setHeader("Reading copy").addWidget(CardService.newTextParagraph().setText("Kept current on the e-ink device; your marks become notes, never edits.")).addWidget(folders).addWidget(pagePicker(s, "copy", tag)).addWidget(CardService.newButtonSet().addButton(CardService.newTextButton().setText("Send as a reading copy").setOnClickAction(sendCopy))));
    return builder.build();
  }
  function onDocsHomepage(e) {
    return card(e);
  }
  function onFileScopeGranted(e) {
    return card(e);
  }
  function allowThisDoc() {
    return CardService.newEditorFileScopeActionResponseBuilder().requestFileScopeForActiveDocument().build();
  }
  function sendFromPanel(e) {
    const docId = e.commonEventObject.parameters.docId;
    const mode = e.commonEventObject.parameters.mode === "copy" ? "copy" : "proof";
    const picked = e.commonEventObject.formInputs?.folder?.[""]?.stringInputs?.value?.[0];
    const folder = mode === "copy" ? folderPath(picked).join("/") || void 0 : void 0;
    const page = e.commonEventObject.formInputs?.[`${mode}Page`]?.[""]?.stringInputs?.value?.[0] || void 0;
    const s = panelSettings();
    const file = DriveApp.getFileById(docId);
    if (mode === "copy") {
      const tag = parseTag(file.getDescription());
      file.setDescription(withTag(file.getDescription(), { mode: "copy", requested: false, folder, page, updated: tag?.mode === "copy" ? tag.updated : void 0 }));
    }
    const request = { op: "send", docId, mode, folder, page };
    panelInbox(s).createFile(`panel-${docId}-${Date.now()}.json`, JSON.stringify(request), "application/json");
    const notice = mode === "proof" ? "Sending a proof. It will be in your proofs folder within a minute; then sync." : `Sending a reading copy to ${folder || "your copies folder"} within a minute; then sync.`;
    return CardService.newActionResponseBuilder().setNotification(CardService.newNotification().setText(notice)).setNavigation(CardService.newNavigation().updateCard(card(e, notice))).build();
  }

  // script/main.ts
  var SCAN_EVERY_MS = 5 * 60 * 1e3;
  var COPY_QUIET_MS = 30 * 60 * 1e3;
  var ANSWERS_KEPT_MS = 24 * 60 * 60 * 1e3;
  var DOC_MIME = "application/vnd.google-apps.document";
  function setup() {
    const s = settings();
    inbox(s);
    ScriptApp.getProjectTriggers().filter((t) => t.getHandlerFunction() === "run").forEach((t) => ScriptApp.deleteTrigger(t));
    ScriptApp.newTrigger("run").timeBased().everyMinutes(1).create();
    const watching = watcherConfigured() ? "watching the e-ink device every minute (status shows the folders)" : "not watching the e-ink device (no FOLDER_IDS, or no GITHUB_TOKEN and GITHUB_REPO, or TARGET url without WATCH_URL)";
    const paper = paperConfigured() ? `paper from ${paperRepos().join(", ")} every minute` : "no paper from GitHub (no repo with a token: repos.json, GITHUB_REPOS or GITHUB_REPO, and GITHUB_TOKEN)";
    console.log(`freehand is set up: ${watching}; ${paper}; inbox every minute; tagged Docs every 5 minutes.`);
    run();
  }
  function run() {
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(1e3)) return;
    try {
      try {
        watchTablet(computerIsWatching);
      } catch (e) {
        console.log(`watcher: ${message(e)}`);
      }
      const s = settings();
      handleInbox(s);
      try {
        pullPaper({ sent: s.sent.folderId, documents: (s.documents || s.copies).folderId, copies: s.copies.folderId, proofs: s.proofs.folderId, timeZone: zoneOf(s) });
      } catch (e) {
        console.log(`paper: ${message(e)}`);
      }
      const props3 = PropertiesService.getScriptProperties();
      const last = Number(props3.getProperty("LAST_SCAN") || 0);
      if (Date.now() - last >= SCAN_EVERY_MS) {
        scanTags(s);
        props3.setProperty("LAST_SCAN", String(Date.now()));
      }
    } finally {
      lock.releaseLock();
    }
  }
  function scanNow() {
    scanTags(settings());
  }
  function status() {
    const s = settings();
    console.log(JSON.stringify({
      settings: s,
      inbox: inbox(s).getId(),
      watcher: watcherStatus(),
      paperFromGitHub: paperConfigured(),
      tagged: taggedDocs().map((d) => `${d.name}: ${d.description}`),
      triggers: ScriptApp.getProjectTriggers().map((t) => t.getHandlerFunction())
    }, null, 2));
  }
  function dispatchNow() {
    dispatch();
    console.log("Asked the watcher's target to start the reading.");
  }
  function computerIsWatching() {
    try {
      const alive = firstLive(inbox(settings()).getFilesByName(ALIVE_FILE));
      return alive !== null && handedOff(alive.getBlob().getDataAsString(), Date.now());
    } catch {
      return false;
    }
  }
  function zoneOf(s) {
    return s.timeZone || Session.getScriptTimeZone();
  }
  function settings() {
    const id = PropertiesService.getScriptProperties().getProperty("FREEHAND_FOLDER_ID");
    if (!id) throw new Error('Set the script property FREEHAND_FOLDER_ID to your Drive "freehand" folder.');
    const file = firstLive(DriveApp.getFolderById(id).getFilesByName("settings.json"));
    if (!file) throw new Error("No settings.json in the freehand folder.");
    return JSON.parse(file.getBlob().getDataAsString());
  }
  function inbox(s) {
    if (s.inbox) return DriveApp.getFolderById(s.inbox.folderId);
    const id = PropertiesService.getScriptProperties().getProperty("FREEHAND_FOLDER_ID") || "";
    const parent = DriveApp.getFolderById(id);
    return firstLive(parent.getFoldersByName("inbox")) || parent.createFolder("inbox");
  }
  function tabletFolder(s, path) {
    let folder = DriveApp.getFolderById((s.documents || s.copies).folderId);
    for (const name of path) {
      folder = firstLive(folder.getFoldersByName(name)) || folder.createFolder(name);
    }
    return folder;
  }
  function handleInbox(s) {
    const folder = inbox(s);
    const files = folder.getFiles();
    const waiting2 = [];
    const answered = {};
    const now = Date.now();
    while (files.hasNext()) {
      const f = files.next();
      const n = f.getName();
      if (/\.done\.json$/.test(n)) {
        answered[n] = true;
        if (now - f.getDateCreated().getTime() > ANSWERS_KEPT_MS) trashQuietly(f);
      } else if (/\.json$/.test(n)) {
        waiting2.push(f);
      }
    }
    for (const file of waiting2) {
      const name = file.getName();
      const answerName = name.replace(/\.json$/, ".done.json");
      if (answered[answerName]) {
        trashQuietly(file);
        continue;
      }
      let answer;
      try {
        const req = JSON.parse(file.getBlob().getDataAsString());
        answer = { ok: true, ...handle(s, req) };
      } catch (e) {
        answer = { ok: false, error: message(e) };
      }
      answer.request = name;
      answer.at = (/* @__PURE__ */ new Date()).toISOString();
      folder.createFile(answerName, JSON.stringify(answer, null, 2), "application/json");
      trashQuietly(file);
      console.log(`${name}: ${answer.ok ? "done" : `failed: ${String(answer.error)}`}`);
    }
  }
  function handle(s, req) {
    if (req.op === "send") {
      const file = DriveApp.getFileById(req.docId);
      const tag = parseTag(file.getDescription());
      const mode = req.mode || tag?.mode || "proof";
      const record = sendDoc(s, { docId: req.docId, mode, folder: req.folder ?? tag?.folder, page: req.page }, tag);
      return { record };
    }
    if (req.op === "scan") return { sent: scanTags(s) };
    if (req.op === "clear") return clearFiles(s, req.fileIds || []);
    if (req.op === "paper") return { repos: paperStatus() };
    throw new Error(`unknown op: ${req.op}`);
  }
  function clearFiles(s, ids) {
    const cleared = [], refused = [];
    for (const id of ids) {
      try {
        const f = DriveApp.getFileById(id);
        const parents = f.getParents();
        let inProofs = false;
        while (parents.hasNext()) if (parents.next().getId() === s.proofs.folderId) inProofs = true;
        if (!inProofs || !/\.(pdf|mark)$/i.test(f.getName())) {
          refused.push(`${f.getName()}: not a proof in the proofs folder`);
          continue;
        }
        f.setTrashed(true);
        cleared.push(f.getName());
      } catch (e) {
        refused.push(`${id}: ${message(e)}`);
      }
    }
    return { cleared, refused };
  }
  function taggedDocs() {
    const drive = need(Drive, "Drive");
    const out = [];
    let pageToken;
    do {
      const page = drive.Files.list({
        q: `mimeType = '${DOC_MIME}' and fullText contains 'freehand' and trashed = false`,
        fields: "nextPageToken, files(id, name, description, modifiedTime)",
        pageSize: 100,
        pageToken
      });
      for (const f of page.files || []) {
        if (f.id && f.name && f.modifiedTime && parseTag(f.description)) {
          out.push({ id: f.id, name: f.name, description: f.description || "", modifiedTime: f.modifiedTime });
        }
      }
      pageToken = page.nextPageToken || void 0;
    } while (pageToken);
    return out;
  }
  function scanTags(s) {
    const props3 = PropertiesService.getScriptProperties();
    const sent = [];
    for (const doc of taggedDocs()) {
      const tag = parseTag(doc.description);
      if (!tag || tag.error) continue;
      const copyKey = `copy:${doc.id}`;
      if (tag.mode === "proof" && !tag.requested) continue;
      if (tag.mode === "copy") {
        const changed = Date.parse(doc.modifiedTime);
        if (changed <= Number(props3.getProperty(copyKey) || 0)) continue;
        if (Date.now() - changed < COPY_QUIET_MS) continue;
      }
      try {
        const record = sendDoc(s, { docId: doc.id, mode: tag.mode, folder: tag.folder }, tag);
        sent.push(record.name);
      } catch (e) {
        const file = DriveApp.getFileById(doc.id);
        file.setDescription(withTag(file.getDescription(), { ...tag, error: message(e) }));
        console.log(`${doc.name}: ${message(e)}`);
      }
      if (tag.mode === "copy") props3.setProperty(copyKey, String(DriveApp.getFileById(doc.id).getLastUpdated().getTime()));
    }
    return sent;
  }
  function sendDoc(s, req, tag) {
    const src = DriveApp.getFileById(req.docId);
    const title = src.getName();
    const date = Utilities.formatDate(/* @__PURE__ */ new Date(), zoneOf(s), "yyyy-MM-dd");
    const sentFolder = DriveApp.getFolderById(s.sent.folderId);
    const round = nextRound(title, req.mode, baseNames(sentFolder));
    const name = recordName(title, req.mode, round, date);
    const revision = need(Docs, "Docs").Documents.get(req.docId).revisionId || "";
    const version = `rev ${revision.slice(0, 10)}`;
    const source = { label: `Google Doc: ${title}`, kind: "google-doc", id: req.docId, revision };
    const label = footerLabel({ source: source.label, mode: req.mode, round, date, version });
    const markdown = exportMarkdown(req.docId);
    const asked = req.page ?? (tag && tag.mode === req.mode ? tag.page : void 0);
    const page = resolvePage([s.page, asked].map((words) => readPage(words, s.presets)));
    checkPage(req.mode, page);
    const work = src.makeCopy(`${name} (being made)`, sentFolder);
    try {
      const doc = DocumentApp.openById(work.getId());
      const images = layOut(doc, label, req.mode, source.label, pageLayout(page));
      doc.saveAndClose();
      const pdf = work.getAs("application/pdf").setName(pdfName(title, req.mode, round, date));
      const bytes = pdf.getBytes();
      const pages = countPdfPages(Utilities.newBlob(bytes).getDataAsString("ISO-8859-1"));
      const target2 = req.mode === "proof" ? DriveApp.getFolderById(s.proofs.folderId) : req.folder ? tabletFolder(s, folderPath(req.folder)) : DriveApp.getFolderById(s.copies.folderId);
      const pdfId = req.mode === "copy" ? writeInPlace(target2, pdf) : target2.createFile(pdf).getId();
      const record = buildRecord({
        title,
        mode: req.mode,
        round,
        date,
        sentAt: (/* @__PURE__ */ new Date()).toISOString(),
        source,
        version,
        pages,
        images,
        sha256: hex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes)),
        madeBy: "freehand-script",
        pdfId,
        page
      });
      sentFolder.createFile(`${name}.json`, JSON.stringify(record, null, 2) + "\n", "application/json");
      sentFolder.createFile(`${name}.md`, snapshot(markdown, images), "text/markdown");
      const base = tag || { mode: req.mode, requested: false };
      const next = req.mode === "proof" ? { mode: "proof", requested: false, round, sent: date, folder: base.folder, page: asked } : { mode: "copy", requested: false, folder: req.folder || base.folder, page: asked, updated: date };
      src.setDescription(withTag(src.getDescription(), next));
      console.log(`sent ${record.pdf} (${pages ?? "?"} pages)`);
      return record;
    } finally {
      work.setTrashed(true);
    }
  }
  function layOut(doc, label, mode, sourceLabel, page) {
    const body = doc.getBody();
    const tags = body.getImages().map((img) => img.getAltTitle() || null);
    const pt = POINTS_PER_INCH;
    body.setPageWidth(page.width * pt).setPageHeight(page.height * pt).setMarginTop(page.margin.top * pt).setMarginBottom(page.margin.bottom * pt).setMarginLeft(page.margin.left * pt).setMarginRight(page.margin.right * pt);
    const width = Math.floor(textWidthPt(page));
    for (const img of body.getImages()) {
      const w = img.getWidth();
      if (w > width) img.setHeight(Math.round(img.getHeight() * width / w)).setWidth(width);
    }
    const paragraphs = body.getParagraphs();
    for (const p of paragraphs) p.setLineSpacing(page.docLineSpacing);
    if (page.room) leaveRoom(paragraphs, page.room * pt);
    const footer = doc.getFooter() || doc.addFooter();
    footer.clear();
    footer.appendParagraph(label).editAsText().setFontSize(7).setForegroundColor("#777777");
    if (mode === "proof") {
      body.appendPageBreak();
      body.appendParagraph(DONE_PAGE.heading).setHeading(DocumentApp.ParagraphHeading.HEADING1);
      body.appendParagraph(DONE_PAGE.body);
      const box = body.appendParagraph(`☐  ${DONE_PAGE.box}`);
      box.setSpacingBefore(36).setSpacingAfter(36);
      box.editAsText().setFontSize(20).setBold(true).setFontSize(0, 0, 48);
      body.appendParagraph(DONE_PAGE.hint(sourceLabel)).editAsText().setFontSize(9).setForegroundColor("#444444");
    }
    return tags;
  }
  function leaveRoom(paragraphs, room) {
    const H = DocumentApp.ParagraphHeading;
    const ranks = [H.TITLE, H.SUBTITLE, H.HEADING1, H.HEADING2, H.HEADING3, H.HEADING4, H.HEADING5, H.HEADING6];
    const rank = (p) => ranks.indexOf(p.getHeading());
    let above = null;
    let last = null;
    for (const p of paragraphs) {
      const r = rank(p);
      if (r < 0 && !p.getText().trim()) continue;
      if (r >= 0 && above !== null && !(above >= 0 && above < r)) p.setSpacingBefore(room);
      above = r;
      last = p;
    }
    if (last) last.setSpacingAfter(room);
  }
  function exportMarkdown(docId) {
    const res = UrlFetchApp.fetch(
      `https://www.googleapis.com/drive/v3/files/${docId}/export?mimeType=${encodeURIComponent("text/markdown")}`,
      { headers: { Authorization: `Bearer ${ScriptApp.getOAuthToken()}` }, muteHttpExceptions: true }
    );
    if (res.getResponseCode() !== 200) throw new Error(`markdown export failed: HTTP ${res.getResponseCode()}`);
    return res.getContentText("UTF-8");
  }
  function writeInPlace(folder, pdf) {
    const existing = firstLive(folder.getFilesByName(pdf.getName() || ""));
    if (!existing) return folder.createFile(pdf).getId();
    const id = existing.getId();
    need(Drive, "Drive").Files.update({}, id, pdf);
    return id;
  }
  function baseNames(folder) {
    const names = [];
    const files = folder.getFiles();
    while (files.hasNext()) {
      const n = files.next().getName();
      if (n.endsWith(".json") && !n.endsWith(".applied.json")) names.push(n.slice(0, -".json".length));
    }
    return names;
  }
  function need(service, name) {
    if (!service) throw new Error(`Turn on the ${name} advanced service (Services, +, ${name} API).`);
    return service;
  }
  function hex(bytes) {
    return bytes.map((b) => ((b + 256) % 256).toString(16).padStart(2, "0")).join("");
  }
  function message(e) {
    return e instanceof Error ? e.message : String(e);
  }
  function trashQuietly(f) {
    try {
      f.setTrashed(true);
    } catch {
    }
  }
  return __toCommonJS(main_exports);
})();

function setup(e) { return Freehand.setup(e); }
function run(e) { return Freehand.run(e); }
function scanNow(e) { return Freehand.scanNow(e); }
function status(e) { return Freehand.status(e); }
function dispatchNow(e) { return Freehand.dispatchNow(e); }
function onDocsHomepage(e) { return Freehand.onDocsHomepage(e); }
function onFileScopeGranted(e) { return Freehand.onFileScopeGranted(e); }
function allowThisDoc(e) { return Freehand.allowThisDoc(e); }
function sendFromPanel(e) { return Freehand.sendFromPanel(e); }
