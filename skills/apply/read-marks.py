#!/usr/bin/env python3
# Its dependencies, for `uv run` (and `freehand`), which installs them on first use. The same as
# its requirements file, for pip.
# /// script
# requires-python = ">=3.10"
# dependencies = ["supernotelib==0.7.3", "pymupdf>=1.24", "pillow>=10"]
# ///
"""Read the marks on a PDF from a Supernote: each marked page, with the ink drawn over the PDF's own page.

A Supernote keeps your handwriting on a PDF in a `<name>.pdf.mark` file beside it. The .mark holds
ink only, for the pages you marked; this puts each of those pages back together (the PDF page,
fitted to the screen as the e-ink device showed it, with your pen in red and your highlighter as a yellow
tint) and pulls out what text can be read mechanically. Your AI reads the rest from the pictures.

    python3 skills/apply/read-marks.py <file.pdf> [--mark <file.pdf.mark>] [--done-page <n>] --out <dir>

Writes `<dir>/page-<n>.png` for each marked page (n is the PDF's page number) and prints JSON:

    {"pdf": ..., "pages": [{"page": 3, "picture": "<dir>/page-3.png", "page_text": "...",
       "marked": [{"kind": "underline", "text": "..."}], "handwriting": "..."}],
     "done_page": 12, "done_page_marked": true}

`marked` finds underlines and highlights from where the ink sits; strike-throughs, carets, circles,
arrows, ticks and margin notes are not detected, so read those from the picture. `handwriting` is
the e-ink device's own handwriting recognition of the ink, when it has any: a hint, never the source.
`done_page_marked` says only that the Done page has ink on it; look at its picture to see whether
the box is ticked.

Python, unlike the rest of Freehand, because the only maintained parser for Supernote files,
supernotelib, is a Python library. Needs: pip install -r skills/apply/requirements.txt
"""
import argparse
import json
import re
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageFilter, ImageOps, ImageStat

INK = (214, 0, 0)  # the pen, drawn over the page
HIGHLIGHT = (255, 214, 64)  # the highlighter: a tint, so the words stay readable
HYPHENS = ("-", "‐", "‑", "­")  # how a word is broken at the end of a line


def footer_pages(nb):
    """The PDF page number of each page stored in the .mark, in stored order, or None.

    A .mark's footer has one PAGE<n> key per stored page, and supernotelib lists the pages in
    the order of those keys, so the i-th key is the i-th page.
    """
    footer = getattr(getattr(nb, "metadata", None), "footer", None)
    if not footer:
        return None
    numbers = [int(m[1]) for k in footer if (m := re.fullmatch(r"PAGE(\d+)", k))]
    return numbers if len(numbers) == nb.get_total_pages() else None


def ink_mask(ink):
    """White where there is ink. `ink` is the page as drawn: dark on white."""
    return ImageOps.invert(ink.convert("L")).point(lambda v: 255 if v > 40 else 0)


def split_ink(ink):
    """(pen, highlighter) masks. Highlighter strokes are much thicker than pen strokes."""
    everything = ink_mask(ink)
    k = _odd(ink.width * 0.0095)
    thick = everything.filter(ImageFilter.MinFilter(k)).filter(ImageFilter.MaxFilter(k))
    thick = thick.filter(ImageFilter.MaxFilter(5))  # a stroke's rounded ends would otherwise leave slivers of "pen"
    return ImageChops.subtract(everything, thick), thick


def render(page, ink, strokes):
    """The PDF page fitted to the screen, with the marks on top. Returns the picture and
    (scale, left, top): how the page's points became screen pixels."""
    import pymupdf
    pen, thick = strokes
    width, height = ink.size
    scale = min(width / page.rect.width, height / page.rect.height)
    pix = page.get_pixmap(matrix=pymupdf.Matrix(scale, scale), colorspace=pymupdf.csGRAY, alpha=False)
    base = Image.frombytes("L", (pix.width, pix.height), pix.samples).convert("RGB")
    left, top = (width - pix.width) // 2, (height - pix.height) // 2
    picture = Image.new("RGB", (width, height), "white")
    picture.paste(base, (left, top))
    tinted = ImageChops.multiply(picture, Image.new("RGB", (width, height), HIGHLIGHT))
    picture.paste(tinted, (0, 0), thick)
    picture.paste(Image.new("RGB", (width, height), INK), (0, 0), pen)
    return picture, (scale, left, top)


def _odd(n):
    n = max(3, int(n))
    return n if n % 2 else n + 1


def _clip(mask, box):
    x0, y0, x1, y1 = (int(round(v)) for v in box)
    return max(x0, 0), max(y0, 0), min(x1, mask.width), min(y1, mask.height)


def _coverage(mask, box):
    """Share of the box's columns that have any ink in them."""
    x0, y0, x1, y1 = _clip(mask, box)
    if x1 - x0 < 2 or y1 - y0 < 1:
        return 0.0
    columns = mask.crop((x0, y0, x1, y1)).resize((x1 - x0, 1), Image.Resampling.BOX)
    return columns.point(lambda v: 255 if v > 0 else 0).histogram()[255] / (x1 - x0)


def _density(mask, box):
    """Share of the box's area that is ink."""
    x0, y0, x1, y1 = _clip(mask, box)
    if x1 - x0 < 2 or y1 - y0 < 1:
        return 0.0
    return ImageStat.Stat(mask.crop((x0, y0, x1, y1))).mean[0] / 255


def marked_text(page, ink, geometry, strokes, underline=0.6, highlight=0.5):
    """The words under underlines and highlights, as phrases in reading order.

    Thick ink is a highlight; thin ink just under a printed line is an underline.
    """
    scale, left, top = geometry
    thin, thick = strokes
    tight = (ink.width * 0.007, ink.width * 0.012)  # where an underline can sit below the line: tight, then loose
    loose = (ink.width * 0.009, ink.width * 0.019)

    words = []
    for x0, y0, x1, y1, text, block, line, _ in page.get_text("words"):
        r = (x0, y0, x1, y1)
        if page.rotation:
            import pymupdf
            q = pymupdf.Rect(r) * page.rotation_matrix
            r = (q.x0, q.y0, q.x1, q.y1)
        words.append({"text": text, "line": (block, line),
                      "box": (r[0] * scale + left, r[1] * scale + top, r[2] * scale + left, r[3] * scale + top)})
    if not words:
        return []
    bottom = {}  # one bottom per printed line: lines that mix fonts have words with different bottoms
    for w in words:
        bottom[w["line"]] = max(bottom.get(w["line"], 0), w["box"][3])

    for w in words:
        x0, y0, x1, y1 = w["box"]
        low, height = bottom[w["line"]], y1 - y0
        w["kind"] = None
        w["loose"] = _coverage(thin, (x0, low - loose[0], x1, low + loose[1]))
        # by area: the edge of a slanting stroke can brush the next line without covering its words
        if _density(thick, (x0, y0 + 0.2 * height, x1, y1 - 0.2 * height)) >= highlight:
            w["kind"] = "highlight"
        elif _coverage(thin, (x0, low - tight[0], x1, low + tight[1])) >= underline:
            w["kind"] = "underline"

    # a pen drifts at the ends of a long underline: extend it to neighbours on the line with some ink under them
    changed = True
    while changed:
        changed = False
        for i, w in enumerate(words):
            if w["kind"] or w["loose"] < 0.2:
                continue
            for j in (i - 1, i + 1):
                if 0 <= j < len(words) and words[j]["kind"] == "underline" and words[j]["line"] == w["line"]:
                    w["kind"], changed = "underline", True
                    break

    phrases, current = [], None
    for prev, w in zip([None] + words, words):
        if w["kind"] is None:
            current = None
            continue
        if current is None or current["kind"] != w["kind"]:
            current = {"kind": w["kind"], "text": w["text"]}
            phrases.append(current)
        elif current["text"].endswith(HYPHENS) and prev and prev["line"] != w["line"]:
            current["text"] = current["text"][:-1] + w["text"]  # a word broken across lines
        else:
            current["text"] += " " + w["text"]
    return phrases


def is_blank(img):
    return ink_mask(img).getbbox() is None


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("pdf")
    ap.add_argument("--mark", help="the .mark file (default: <pdf>.mark beside the PDF)")
    ap.add_argument("--done-page", type=int, help="the proof's Done page, from its record")
    ap.add_argument("--out", required=True, help="folder for the page pictures")
    a = ap.parse_args()

    import pymupdf
    import supernotelib as sn
    from supernotelib.converter import ImageConverter, TextConverter

    pdf = Path(a.pdf)
    mark = Path(a.mark) if a.mark else pdf.with_name(pdf.name + ".mark")
    if not mark.exists():
        sys.exit(f"no marks: {mark} not found (nothing marked yet, or not synced)")
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)

    nb = sn.load_notebook(str(mark))
    numbers = footer_pages(nb)
    if numbers is None:
        sys.exit(f"{mark.name}: can't tell which PDF page each marked page belongs to")
    doc = pymupdf.open(str(pdf))
    images, texts = ImageConverter(nb), TextConverter(nb)

    pages = []
    for i, number in enumerate(numbers):
        ink = images.convert(i)
        if is_blank(ink) or not 1 <= number <= len(doc):
            continue
        page = doc[number - 1]
        strokes = split_ink(ink)
        picture, geometry = render(page, ink, strokes)
        path = out / f"page-{number}.png"
        picture.save(path)
        try:
            handwriting = (texts.convert(i) or "").strip()
        except Exception:
            handwriting = ""
        pages.append({"page": number, "picture": str(path), "page_text": page.get_text().strip(),
                      "marked": marked_text(page, ink, geometry, strokes), "handwriting": handwriting})
    pages.sort(key=lambda p: p["page"])

    result = {"pdf": pdf.name, "pages": pages}
    if a.done_page:
        result["done_page"] = a.done_page
        result["done_page_marked"] = any(p["page"] == a.done_page for p in pages)
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
