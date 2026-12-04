#!/usr/bin/env python3
# Its dependencies, for `uv run` (and `freehand`), which installs them on first use. The same as
# its requirements file, for pip.
# /// script
# requires-python = ">=3.10"
# dependencies = ["supernotelib==0.7.3", "pillow>=10"]
# ///
"""Track a Supernote's notebooks page by page: what's new, what changed, and what's left to read.

    python3 skills/read/read-pages.py --state <dir> scan <file.note>... [--out <dir>] [--since YYYY-MM-DD]
    python3 skills/read/read-pages.py --state <dir> status [<notebook>]
    python3 skills/read/read-pages.py --state <dir> set <notebook> <page>... <status>

`--state` is a folder you keep, for example in your notes repo. It holds one small JSON file per
notebook with each page's id, creation date, a fingerprint of its ink and its status, and nothing
about what the page says, so it's safe to commit. The pictures and the e-ink device's handwriting
recognition are only ever written to `--out`, a scratch folder (by default a new temporary one),
for your AI to read and then delete.

`scan` records every page and draws each page still waiting to be read, new or changed, as
`<out>/<notebook>/p<page>.png`, with `p<page>.json` beside it (keywords, titles and handwriting
recognition from the e-ink device). It prints JSON: every notebook, its counts, and the pages waiting.

Statuses: unparsed (never read) -> parsed (transcribed) -> processed (filed into your notes).
A page whose ink, keywords or titles change after it was read becomes `changed`, so it is read
again. `blank` pages need nothing. `removed` pages were deleted on the e-ink device. `archived` and
`skipped` are set aside on purpose; `--since` skips pages created before a date, for a first
scan of an old notebook.

A page is a page number or a page id. A .mark (marks on a PDF) is not a notebook: use
skills/apply/read-marks.py for those.

Python, unlike the rest of Freehand, because supernotelib, the only maintained parser for
Supernote files, is a Python library. Needs: pip install -r skills/read/requirements.txt
"""
import hashlib
import json
import re
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

STATUSES = {"unparsed", "changed", "parsed", "processed", "blank", "removed", "archived", "skipped"}
WAITING = {"unparsed", "changed"}


def now():
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def slugify(name):
    name = re.sub(r"\.note$", "", name)
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:60].rstrip("-")


class Store:
    """The state folder: one <notebook>.json per notebook."""

    def __init__(self, root):
        self.root = Path(root)

    def load(self, slug):
        p = self.root / f"{slug}.json"
        return json.loads(p.read_text()) if p.exists() else None

    def save(self, slug, state):
        self.root.mkdir(parents=True, exist_ok=True)
        (self.root / f"{slug}.json").write_text(json.dumps(state, indent=2) + "\n")

    def all(self):
        return [json.loads(f.read_text()) for f in sorted(self.root.glob("*.json")) if not f.name.startswith("_")]

    def slug_for(self, name):
        """Two notebooks can shorten to the same slug: add -2, -3... so each keeps its own state."""
        base = slugify(name)
        slug, n = base, 1
        while True:
            s = self.load(slug)
            if s is None or s.get("source") == name:
                return slug
            n += 1
            slug = f"{base}-{n}"


def created_on(pid):
    """Supernote page ids start with P and the creation time (yyyymmddhhmmss)."""
    m = re.match(r"P(\d{8})", pid or "")
    return f"{m[1][:4]}-{m[1][4:6]}-{m[1][6:8]}" if m else None


def page_hash(page):
    """A fingerprint of the page's ink, to tell whether it changed."""
    h = hashlib.sha256()
    layers = page.get_layers() if page.is_layer_supported() else [page]
    for layer in layers:
        c = layer.get_content()
        if c:
            h.update(c)
    return h.hexdigest()[:16]


def is_blank(img):
    from PIL import ImageOps
    return ImageOps.invert(img.convert("L")).point(lambda v: 255 if v > 40 else 0).getbbox() is None


def text(value):
    return value.decode("utf-8", "replace") if isinstance(value, bytes) else (value or "")


def find(state, page):
    """A page by id or number. A removed page keeps its number, so prefer the page still there."""
    if page in state["pages"]:
        return page, state["pages"][page]
    hits = [(pid, e) for pid, e in state["pages"].items() if str(e["page"]) == str(page)]
    live = [h for h in hits if h[1]["status"] != "removed"]
    if live or hits:
        return (live or hits)[0]
    sys.exit(f"no page {page} in {state['slug']}")


def scan(store, paths, out, since=None):
    import supernotelib as sn
    from supernotelib.converter import ImageConverter, TextConverter

    report = []
    for raw in paths:
        path = Path(raw)
        if path.suffix == ".mark":
            print(f"skip {path.name}: marks on a PDF are read with skills/apply/read-marks.py", file=sys.stderr)
            continue
        slug = store.slug_for(path.name)
        nb = sn.load_notebook(str(path))
        state = store.load(slug) or {"freehand": 1, "slug": slug, "source": path.name, "pages": {}}
        keywords, titles = {}, {}
        for k in nb.get_keywords():
            keywords.setdefault(k.get_page_number(), []).append(text(k.get_keyword()).strip())
        for t in nb.get_titles():
            titles.setdefault(t.get_page_number(), []).append(text(t.get_content()).strip())

        images, texts = ImageConverter(nb), TextConverter(nb)
        counts = {"new": 0, "changed": 0, "unchanged": 0, "blank": 0, "skipped": 0}
        seen, waiting = set(), []
        for i in range(nb.get_total_pages()):
            page = nb.get_page(i)
            pid = page.get_pageid() or f"index-{i}"
            seen.add(pid)
            marks = [m for m in keywords.get(i, []) + titles.get(i, []) if m]
            digest = page_hash(page)
            if marks:  # a keyword added after the page was read is a change too
                digest = hashlib.sha256((digest + json.dumps(marks, ensure_ascii=False)).encode()).hexdigest()[:16]
            prev = state["pages"].get(pid)
            entry = {"page": i + 1, "hash": digest}
            if created_on(pid):
                entry["created"] = created_on(pid)

            if prev and prev["hash"] == digest:
                prev["page"] = i + 1
                counts["unchanged"] += 1
                if prev["status"] not in WAITING:
                    continue
                entry = prev  # still waiting from an earlier scan: draw it again below
            elif since and entry.get("created") and entry["created"] < since and not prev:
                state["pages"][pid] = {**entry, "status": "skipped"}
                counts["skipped"] += 1
                continue
            else:
                was = (prev or {}).get("status")
                entry["status"] = "changed" if was in {"parsed", "processed", "changed"} else "unparsed"
                counts["changed" if entry["status"] == "changed" else "new"] += 1
                entry["seen_at"] = now()
                state["pages"][pid] = entry

            img = images.convert(i)
            if is_blank(img):
                entry["status"] = "blank"
                counts["blank"] += 1
                continue
            folder = out / slug
            folder.mkdir(parents=True, exist_ok=True)
            picture = folder / f"p{i + 1:04d}.png"
            img.convert("L").save(picture)
            try:
                recognition = (texts.convert(i) or "").strip()
            except Exception:
                recognition = ""
            details = {"notebook": slug, "page": i + 1, "page_id": pid, "created": entry.get("created"),
                       "status": entry["status"], "keywords": keywords.get(i, []),
                       "titles": [t for t in titles.get(i, []) if t], "handwriting": recognition}
            picture.with_suffix(".json").write_text(json.dumps(details, indent=2, ensure_ascii=False))
            waiting.append({**details, "picture": str(picture)})

        for pid, e in state["pages"].items():
            if pid not in seen:
                e["status"] = "removed"
        state["scanned_at"] = now()
        store.save(slug, state)
        print(f"{slug}: {nb.get_total_pages()} pages | " + " | ".join(f"{k} {v}" for k, v in counts.items()),
              file=sys.stderr)
        report.append({"notebook": slug, "file": path.name, "pages": nb.get_total_pages(), "counts": counts,
                       "waiting": waiting})
    print(json.dumps({"out": str(out), "notebooks": report}, indent=2, ensure_ascii=False))


def status(store, slug=None):
    states = [store.load(slug)] if slug else store.all()
    for s in states:
        if not s:
            sys.exit(f"no state for {slug}")
        tally, todo = {}, []
        for e in s["pages"].values():
            tally[e["status"]] = tally.get(e["status"], 0) + 1
            if e["status"] in WAITING:
                todo.append(e["page"])
        nxt = f" | next: {sorted(todo)[:10]}" if todo else ""
        print(f"{s['slug']}: " + ", ".join(f"{k} {v}" for k, v in sorted(tally.items())) + nxt)


def set_status(store, slug, pages, new):
    if new not in STATUSES:
        sys.exit(f"status must be one of {sorted(STATUSES)}")
    s = store.load(slug) or sys.exit(f"no state for {slug}")
    for p in pages:
        _, e = find(s, p)
        e["status"] = new
        if new in {"parsed", "processed"}:
            e["read_at"] = now()
    store.save(slug, s)
    status(store, slug)


def main():
    a = sys.argv[1:]
    if "--state" not in a or a.index("--state") + 1 >= len(a):
        print(__doc__)
        sys.exit(0 if not a or a[0] in {"-h", "--help"} else 1)
    i = a.index("--state")
    store = Store(a[i + 1])
    a = a[:i] + a[i + 2:]

    def option(name):
        nonlocal a
        if name in a and a.index(name) + 1 < len(a):
            j = a.index(name)
            value = a[j + 1]
            a = a[:j] + a[j + 2:]
            return value
        return None

    out, since = option("--out"), option("--since")
    cmd = a[0] if a else ""
    if cmd == "scan" and len(a) > 1:
        scan(store, a[1:], Path(out) if out else Path(tempfile.mkdtemp(prefix="freehand-pages-")), since)
    elif cmd == "status":
        status(store, a[1] if len(a) > 1 else None)
    elif cmd == "set" and len(a) >= 4:
        set_status(store, a[1], a[2:-1], a[-1])
    else:
        print(__doc__)
        sys.exit(1)


if __name__ == "__main__":
    main()
