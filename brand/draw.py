# /// script
# requires-python = ">=3.10"
# dependencies = ["fonttools[woff]==4.55.3"]
# ///
"""
Draws Freehand's brand files: the mark, the wordmark, the diagrams the docs show and the site's pictures.

    uv run --script brand/draw.py

Everything is drawn the way the brand board says (brand/README.md): black ink on white paper,
boxes and arrows that look drawn by hand, tone from hatching, and words in Sav Hand. GitHub shows
an SVG as an image, which can't load a web font, so every handwritten word is turned into outlines
here. Labels in machine type (file names, commands) stay text, in the system's monospace.

The wobble is seeded, so running this again draws the same files.
"""
from __future__ import annotations

import random
from pathlib import Path

from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

HERE = Path(__file__).parent
ROOT = HERE.parent
INK, INK2, PAPER = '#0a0a0a', '#4a4a48', '#ffffff'
RULE, PENCIL, GREY = '#d8d8d4', '#9a9a96', '#c9c9c5'   # a box's faint edge, a darker pencil line, a line of type
DARK_INK = '#f0f0ec'
# Dark mode: light ink on dark paper. Each colour has its partner, with about the same contrast
# against its paper, so a drawing reads the same in both. site/style.css and the docs' freehand.css
# use the same values.
DARK = {INK: DARK_INK, INK2: '#a3a39e', PAPER: '#141413', RULE: '#3a3a37', PENCIL: '#6e6e6a', GREY: '#41413e'}
MONO = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace"
FONTS = {w: TTFont(HERE / 'fonts' / f'SavHand-{n}.woff2') for w, n in ((400, 'Regular'), (700, 'Bold'), (900, 'Black'))}


# ---------------------------------------------------------------------------------------------
# Handwriting as outlines

def text_width(s: str, size: float, weight: int = 400) -> float:
    f = FONTS[weight]
    cmap, hmtx, upm = f.getBestCmap(), f['hmtx'], f['head'].unitsPerEm
    return sum(hmtx[cmap.get(ord(c), '.notdef')][0] for c in s) * size / upm


def ink_below(s: str, size: float, weight: int) -> float:
    """How far the letters' ink reaches below the baseline: Sav Hand writes a little under its line."""
    f = FONTS[weight]
    cmap, glyphs, upm = f.getBestCmap(), f.getGlyphSet(), f['head'].unitsPerEm
    lowest = 0.0
    for c in s:
        pen = BoundsPen(glyphs)
        glyphs[cmap.get(ord(c), '.notdef')].draw(pen)
        if pen.bounds:
            lowest = min(lowest, pen.bounds[1])
    return -lowest * size / upm


def fit(s: str, size: float, weight: int, room: float) -> float:
    """The size, made smaller if the words would run past the room they have."""
    return min(size, size * room / text_width(s, size, weight))


def hand(s: str, x: float, y: float, size: float, weight: int = 400, anchor: str = 'start') -> str:
    """Words in Sav Hand at baseline y, as one path."""
    f = FONTS[weight]
    cmap, glyphs, hmtx, upm = f.getBestCmap(), f.getGlyphSet(), f['hmtx'], f['head'].unitsPerEm
    k = size / upm
    if anchor == 'middle':
        x -= text_width(s, size, weight) / 2
    pen = SVGPathPen(glyphs, ntos=lambda v: f'{v:.1f}'.rstrip('0').rstrip('.'))  # a tenth of a pixel is plenty, and keeps the files small
    for c in s:
        name = cmap.get(ord(c), '.notdef')
        glyphs[name].draw(TransformPen(pen, (k, 0, 0, -k, x, y)))
        x += hmtx[name][0] * k
    return f'<path d="{pen.getCommands()}" fill="{INK}"/>'


def mono(s: str, x: float, y: float, size: float = 13, color: str = INK2, anchor: str = 'start', weight: int = 400) -> str:
    s = s.replace('&', '&amp;').replace('<', '&lt;')
    return f'<text x="{x}" y="{y}" font-family="{MONO}" font-size="{size}" font-weight="{weight}" fill="{color}" text-anchor="{anchor}">{s}</text>'


# ---------------------------------------------------------------------------------------------
# Drawn shapes

def wobble(rng: random.Random, n: float = 1.4) -> float:
    return rng.uniform(-n, n)


def box(x: float, y: float, w: float, h: float, seed: int, stroke: float = 2.2, dashed: bool = False, fill: str = PAPER) -> str:
    """A box drawn by hand: corners a little off, edges a little bowed."""
    r = random.Random(seed)
    pts = [(x + wobble(r), y + wobble(r)), (x + w + wobble(r), y + wobble(r)), (x + w + wobble(r), y + h + wobble(r)), (x + wobble(r), y + h + wobble(r))]
    d = f'M{pts[0][0]:.1f} {pts[0][1]:.1f}'
    for i in range(4):
        (x1, y1), (x2, y2) = pts[i], pts[(i + 1) % 4]
        mx, my = (x1 + x2) / 2 + wobble(r, 1.8), (y1 + y2) / 2 + wobble(r, 1.8)
        d += f' Q{mx:.1f} {my:.1f} {x2:.1f} {y2:.1f}'
    dash = ' stroke-dasharray="7 7"' if dashed else ''
    return f'<path d="{d} Z" fill="{fill}" stroke="{INK}" stroke-width="{stroke}" stroke-linejoin="round"{dash}/>'


def line(points: list[tuple[float, float]], seed: int, head: bool = False, dashed: bool = False, stroke: float = 2.4) -> str:
    """One pen stroke through the points; an open head at the end if it's an arrow."""
    r = random.Random(seed)
    d = f'M{points[0][0]:.1f} {points[0][1]:.1f}'
    for (x1, y1), (x2, y2) in zip(points, points[1:]):
        d += f' Q{(x1 + x2) / 2 + wobble(r, 1.2):.1f} {(y1 + y2) / 2 + wobble(r, 1.2):.1f} {x2:.1f} {y2:.1f}'
    dash = ' stroke-dasharray="7 7"' if dashed else ''
    out = f'<path d="{d}" fill="none" stroke="{INK}" stroke-width="{stroke}" stroke-linecap="round" stroke-linejoin="round"{dash}/>'
    if head:
        (x1, y1), (x2, y2) = points[-2], points[-1]
        dx, dy = x2 - x1, y2 - y1
        n = (dx * dx + dy * dy) ** 0.5 or 1
        ux, uy = dx / n, dy / n
        a = (x2 - 13 * ux - 7 * uy, y2 - 13 * uy + 7 * ux)
        b = (x2 - 13 * ux + 7 * uy, y2 - 13 * uy - 7 * ux)
        out += f'<path d="M{a[0]:.1f} {a[1]:.1f} L{x2:.1f} {y2:.1f} L{b[0]:.1f} {b[1]:.1f}" fill="none" stroke="{INK}" stroke-width="{stroke}" stroke-linecap="round" stroke-linejoin="round"/>'
    return out


HATCH = (f'<pattern id="hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">'
         f'<line x1="0" y1="0" x2="0" y2="7" stroke="{INK}" stroke-width="1.8"/></pattern>')


def card(x: float, y: float, w: float, h: float, lines: list[tuple[str, float, int]], seed: int, **kw) -> str:
    """A drawn box with handwritten lines centred in it: (words, size, weight) each."""
    gap = 6
    lines = [(t, fit(t, s, wt, w - 28), wt) for t, s, wt in lines]
    heights = [s * 1.05 for _, s, _ in lines]
    top = y + (h - sum(heights) - gap * (len(lines) - 1)) / 2
    out = box(x, y, w, h, seed, **kw)
    for (words, size, weight), lh in zip(lines, heights):
        top += lh
        out += hand(words, x + w / 2, top - size * 0.22, size, weight, 'middle')
        top += gap
    return out


def paper_card(x: float, y: float, w: float, h: float, lines: list[tuple[str, float, int]], seed: int) -> str:
    """The device, or paper: a hatched box with its words on a white label."""
    out = box(x, y, w, h, seed, stroke=3, fill='url(#hatch)')
    lw = max(text_width(t, s, wt) for t, s, wt in lines) + 28
    lh = sum(s * 1.05 for _, s, _ in lines) + 6 * (len(lines) - 1) + 20
    return out + card(x + (w - lw) / 2, y + (h - lh) / 2, lw, lh, lines, seed + 1, stroke=2)


def device_card(cx: float, cy: float, w: float, lines: list[tuple[str, float, int]], seed: int) -> str:
    """The device in a diagram, drawn like the hero and the Ask shells: portrait at their 340 by 444,
    a thin hatched bezel and a big white screen, with its words written on the screen."""
    h = w * 444 / 340
    x, y = cx - w / 2, cy - h / 2
    inset = w * 24 / 340
    out = box(x, y, w, h, seed, stroke=3, fill='url(#hatch)')
    out += box(x + inset, y + inset, w - 2 * inset, h - 2 * inset, seed + 1, stroke=2.2)
    sx, sw = x + inset, w - 2 * inset
    top = y + inset + 22
    for words, size, weight in lines:
        size = fit(words, size, weight, sw - 24)
        top += size * 1.05
        out += hand(words, cx, top - size * 0.22, size, weight, 'middle')
        top += 6
    # the page below the words, down to the bottom of the screen, with a word circled like the hero's
    bottom = y + h - inset - 16
    fracs = (0.82, 0.7, 0.78, 0.9, 0.64, 0.8, 0.74, 0.86, 0.6, 0.76)
    for i, frac in enumerate(fracs):
        ry = top + 18 + i * 22
        if ry > bottom:
            break
        out += rule(sx + 14, sx + 14 + (sw - 28) * frac, ry, seed + 10 + i, width=7)
        if i == 4:
            a, z = sx + 40, sx + 100
            out += (f'<path d="M{a - 4} {ry - 9} C {a + 16} {ry - 15}, {z + 4} {ry - 12}, {z + 6} {ry} '
                    f'C {z + 7} {ry + 10}, {a + 20} {ry + 12}, {a} {ry + 7} C {a - 10} {ry + 4}, {a - 7} {ry - 8}, {a + 8} {ry - 10}" '
                    f'fill="none" stroke="{INK}" stroke-width="2.4" stroke-linecap="round"/>')
    return out


def svg(w: int, h: int, body: str, title: str) -> str:
    """A sheet of paper: white, so it reads in GitHub's dark mode too."""
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img" aria-label="{title}">'
            f'<title>{title}</title><defs>{HATCH}</defs>'
            f'<rect x="1" y="1" width="{w - 2}" height="{h - 2}" rx="18" fill="{PAPER}" stroke="{RULE}" stroke-width="2"/>{body}</svg>\n')


# ---------------------------------------------------------------------------------------------
# The mark: the writing ✦. Ask Agent's ✦ with its bottom point drawn out into a pen nib, slit and
# breather hole cut through it, coloured in with the same zigzag as Ask Agent's: the plain ✦ answers,
# the nib ✦ writes. The outline is true curves, so every point gets the same rounding (half the
# stroke) and nothing facets at any size.

C = (60, 50)                                          # the centre the sides bow toward
TIPS = [(60, 10), (101, 50), (60, 114), (19, 50)]     # top, right, the nib's tip, left
BOWS = [0.16, 0.38, 0.38, 0.16]                       # the ✦'s top sides curve in; the nib's run nearly straight
HOLE, HOLE_R = (60, 61), 6
ZIGZAG_STEP = 0.2 * (TIPS[1][0] - C[0])            # rows 0.2 of the half-width, as Ask Agent's (ask-agent/src/domain/sparkle.ts)


def control(a: tuple[float, float], b: tuple[float, float], k: float) -> tuple[float, float]:
    """A side's curve is pulled toward the centre: k = 0.5 is a straight line, smaller bows in more."""
    return (C[0] + (a[0] + b[0] - 2 * C[0]) * k, C[1] + (a[1] + b[1] - 2 * C[1]) * k)


SIDES = [(TIPS[i], control(TIPS[i], TIPS[(i + 1) % 4], BOWS[i]), TIPS[(i + 1) % 4]) for i in range(4)]
STAR_D = f'M{TIPS[0][0]} {TIPS[0][1]}' + ''.join(f' Q{c[0]:.2f} {c[1]:.2f} {b[0]} {b[1]}' for _, c, b in SIDES) + ' Z'


def star_points(n: int = 40) -> list[tuple[float, float]]:
    """The same outline as points, for working out where the colouring in turns."""
    pts = []
    for a, c, b in SIDES:
        pts += [((1 - t) ** 2 * a[0] + 2 * (1 - t) * t * c[0] + t * t * b[0], (1 - t) ** 2 * a[1] + 2 * (1 - t) * t * c[1] + t * t * b[1])
                for t in (i / n for i in range(n))]
    return pts + [TIPS[0]]


def zigzag(poly: list[tuple[float, float]], step: float) -> list[tuple[float, float]]:
    """Colouring in, the way Ask Agent's ✦ is: back and forth across the shape, top to bottom."""
    def span(y: float) -> tuple[float, float] | None:
        xs = [ax + (y - ay) / (by - ay) * (bx - ax) for (ax, ay), (bx, by) in zip(poly, poly[1:]) if (ay <= y < by) or (by <= y < ay)]
        return (min(xs), max(xs)) if len(xs) >= 2 else None
    ys = [p[1] for p in poly]
    pts, left, y = [], True, min(ys) + step / 2
    while y + step / 2 < max(ys):
        a, b = span(y), span(y + step / 2)
        if a and b:
            pts += [(a[0], y), (b[1], y + step / 2)] if left else [(a[1], y), (b[0], y + step / 2)]
            left = not left
        y += step
    return pts


def path(pts: list[tuple[float, float]]) -> str:
    return 'M' + ' L'.join(f'{x:.1f} {y:.1f}' for x, y in pts)


# The colouring stops short of the hole and the slit; the small mark's slit and hole are cut out.
# Both are masks rather than white paint, so the dark versions show the background through them.
MARK_DEFS = ('<mask id="nib-clear"><rect x="-10" y="-10" width="140" height="140" fill="#fff"/>'
             f'<circle cx="{HOLE[0]}" cy="{HOLE[1]}" r="{HOLE_R + 3.5}" fill="#000"/>'
             f'<path d="M60 {HOLE[1]} L60 {TIPS[2][1]}" stroke="#000" stroke-width="9"/></mask>'
             '<mask id="nib-cut"><rect x="-10" y="-10" width="140" height="140" fill="#fff"/>'
             f'<circle cx="{HOLE[0]}" cy="{HOLE[1]}" r="6.5" fill="#000"/>'
             f'<path d="M60 {HOLE[1]} L60 {TIPS[2][1] + 6}" stroke="#000" stroke-width="5"/></mask>')
MARK_BODY = (
    f'<path d="{path(zigzag(star_points(), ZIGZAG_STEP))}" fill="none" stroke="{INK}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" mask="url(#nib-clear)"/>'
    f'<path d="{STAR_D}" fill="none" stroke="{INK}" stroke-width="6" stroke-linejoin="round"/>'
    f'<circle cx="{HOLE[0]}" cy="{HOLE[1]}" r="{HOLE_R}" fill="none" stroke="{INK}" stroke-width="3.5"/>'
    f'<path d="M60 {HOLE[1] + HOLE_R + 1.75} L{TIPS[2][0]} {TIPS[2][1]}" stroke="{INK}" stroke-width="3.5" stroke-linecap="round"/>'
)
# 40px and under: the ✦ solid, the slit and hole cut through. The zigzag would close up.
MARK_SMALL = f'<path d="{STAR_D}" fill="{INK}" stroke="{INK}" stroke-width="9" stroke-linejoin="round" mask="url(#nib-cut)"/>'


def mark() -> str:
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" role="img" aria-label="Freehand"><title>Freehand</title><defs>{MARK_DEFS}</defs>{MARK_BODY}</svg>\n'


def mark_small() -> str:
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" role="img" aria-label="Freehand"><title>Freehand</title><defs>{MARK_DEFS}</defs>{MARK_SMALL}</svg>\n'


def wordmark() -> str:
    """The mark and "freehand" in Sav Hand. The hand and the nib say enough; no underline."""
    size, top, scale = 96, 12, 1.05
    tw = text_width('freehand', size, 900)
    w, h = int(150 + tw + 16), 150
    # The word stands on the nib: the bottom of its ink level with the bottom of the nib's tip
    # (the tip plus half its outline's stroke).
    nib_bottom = top + (TIPS[2][1] + 3) * scale
    baseline = nib_bottom - ink_below('freehand', size, 900)
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img" aria-label="freehand">'
            f'<title>freehand</title><defs>{MARK_DEFS}</defs><g transform="translate(6 {top}) scale({scale})">{MARK_BODY}</g>'
            f'{hand("freehand", 150, round(baseline, 1), size, 900)}</svg>\n')


# ---------------------------------------------------------------------------------------------
# The loop: the README's "how it fits together"

def loop() -> str:
    b = hand('the loop', 64, 96, 60, 900)
    b += mono('out to paper, your handwriting comes back, your AI hands it back as edits and notes', 64, 132, 15)
    # what you send: everything is a Google Doc or markdown by then (freehand clip makes an article markdown)
    b += card(64, 296, 240, 120, [('your writing', 26, 700), ('a Google Doc', 21, 400), ('or markdown', 21, 400)], 10)
    b += line([(304, 356), (430, 356)], 31, head=True)
    b += card(432, 296, 280, 120, [('freehand', 36, 900), ('lays it out for a pen', 22, 400)], 40, stroke=3)
    b += line([(712, 356), (887, 356)], 41, head=True)
    b += hand('a PDF', 796, 340, 20, 700, 'middle') + mono('via your sync app', 796, 380, 11, anchor='middle')
    b += device_card(995, 356, 200, [('your e-ink device', 22, 700), ('read, mark, write', 20, 400)], 50)
    b += line([(1097, 356), (1180, 356)], 51, dashed=True)
    b += card(1180, 316, 200, 80, [('Ask Agent', 22, 700), ('ask from the page', 19, 400)], 52, dashed=True)
    # back: pages and marks to your AI, then edits back into the source
    b += line([(995, 490), (995, 660), (715, 660)], 60, head=True)
    b += hand('pages and marks,', 1010, 568, 20) + hand('when you sync', 1010, 592, 20)
    b += card(432, 600, 280, 120, [('your AI', 30, 700), ('reads the pen, links', 21, 400), ('what you know', 21, 400)], 61)
    b += line([(432, 660), (307, 660)], 62, head=True)
    b += hand('hands', 368, 632, 18, 400, 'middle') + hand('it back', 368, 650, 18, 400, 'middle')
    b += card(64, 600, 240, 120, [('back in the source', 25, 700), ('edits, notes, drafts', 21, 400)], 63)
    b += line([(184, 600), (184, 420)], 64, head=True, dashed=True)
    b += hand('and round again', 198, 516, 18)
    b += mono('Start on your computer: freehand init, then freehand watch. Add the freehand script to keep it running with the laptop shut.', 64, 800, 14)
    return svg(1440, 850, b, 'The Freehand loop: your writing, a Google Doc or markdown, goes through freehand to your e-ink device as a PDF; '
               'pages and marks come back to your AI when you sync, and your AI hands them back to the source as edits, notes and drafts.')


def loop_mobile() -> str:
    """The loop for a phone: the same steps stacked down the page, with the way round again up the
    left edge. Drawn at 760 wide so it shows at half size on a phone, where the wide one's words
    would be a quarter size and too small to read."""
    W, cx, cw = 760, 380, 460          # the sheet, and the column of cards: centre and width
    left = cx - cw / 2
    b = hand('the loop', 48, 92, 64, 900)
    b += mono('out to paper, your handwriting comes back,', 48, 136, 22)
    b += mono('your AI hands it back', 48, 166, 22)
    b += card(left, 210, cw, 140, [('your writing', 38, 700), ('a Google Doc or markdown', 28, 400)], 10)
    b += line([(cx, 350), (cx, 418)], 31, head=True)
    b += card(left, 420, cw, 140, [('freehand', 50, 900), ('lays it out for a pen', 30, 400)], 40, stroke=3)
    b += line([(cx, 560), (cx, 658)], 41, head=True)
    b += hand('a PDF', cx + 20, 606, 28, 700) + mono('via your sync app', cx + 20, 636, 18)
    # the device sits in the column like the cards, so the arrows in and out run straight; Ask Agent fits beside it
    dcx, dw = cx, 220
    dh = dw * 444 / 340
    dtop = 660
    b += device_card(dcx, dtop + dh / 2, dw, [('your e-ink device', 30, 700), ('read, mark, write', 26, 400)], 50)
    b += line([(dcx + dw / 2, dtop + dh / 2), (538, dtop + dh / 2)], 51, dashed=True)
    b += card(538, dtop + dh / 2 - 80, 210, 160, [('Ask Agent', 40, 700), ('ask from', 30, 400), ('the page', 30, 400)], 52, dashed=True)
    y = dtop + dh                       # the device's bottom edge
    b += line([(cx, y), (cx, y + 118)], 60, head=True)
    b += hand('pages and marks,', cx + 20, y + 76, 26) + hand('when you sync', cx + 20, y + 104, 26)
    y += 120
    b += card(left, y, cw, 150, [('your AI', 42, 700), ('reads the pen, links', 30, 400), ('what you know', 30, 400)], 61)
    y += 150
    b += line([(cx, y), (cx, y + 88)], 62, head=True)
    b += hand('hands it back', cx + 20, y + 52, 26)
    y += 90
    b += card(left, y, cw, 140, [('back in the source', 38, 700), ('edits, notes, drafts', 30, 400)], 63)
    # round again: out of the source's left side, up the margin, into your writing
    gx = 70
    b += line([(left, y + 70), (gx, y + 70), (gx, 280), (left - 2, 280)], 64, head=True, dashed=True)
    mid = (y + 70 + 280) / 2
    b += f'<g transform="rotate(-90 {gx - 14} {mid})">' + hand('and round again', gx - 14, mid, 26, 400, 'middle') + '</g>'
    y += 140
    b += mono('Start on your computer:', 48, y + 70, 20)
    b += mono('freehand init, then freehand watch.', 48, y + 100, 20)
    H = int(y + 140)
    return svg(W, H, b, 'The Freehand loop: your writing, a Google Doc or markdown, goes through freehand to your e-ink device as a PDF; '
               'pages and marks come back to your AI when you sync, and your AI hands them back to the source as edits, notes and drafts.')


# ---------------------------------------------------------------------------------------------
# Where things plug in: docs/extending.md

SEAMS = [
    ('a device', 'reMarkable, Boox, Kindle Scribe', ['src/core.ts PAGE · src/watch.ts', 'cli/init.ts DEVICES · skills/read, apply']),
    ('a way in', 'Notion, Word, EPUB, email', ['skills/convert/ · skills/send/clip.ts']),
    ('a page', 'your own layout, a book, slides', ["renderers: in a repo's paper.yml"]),
    ('a place', 'Dropbox, OneDrive, iCloud, USB', ['src/place.ts Store · cli/place.ts']),
    ('a trigger', 'file events, webhooks, a shortcut', ['cli/watcher.ts Source, Action']),
    ('a way back', 'Obsidian, Notion, another agent', ['skills/apply/ · skills/read/']),
]


def seams() -> str:
    b = hand('where things plug in', 64, 96, 60, 900)
    b += mono('add a piece at one seam; the loop in the middle never changes', 64, 132, 15)
    rows = (200, 430, 660)
    for side, x, bus, edge in (('left', 64, 492, 424), ('right', 1016, 948, 1016)):
        for i, y in enumerate(rows):
            title, examples, files = SEAMS[i if side == 'left' else i + 3]
            seed = 100 + i + (10 if side == 'right' else 0)
            b += box(x, y, 360, 170, seed, stroke=3 if title == 'a device' else 2.2)
            b += hand(title, x + 22, y + 50, 32, 700) + hand(examples, x + 22, y + 88, fit(examples, 21, 400, 316))
            for j, f in enumerate(files):
                b += mono(f, x + 22, y + 122 + j * 18, 12.5)
            b += line([(edge, y + 85), (bus, y + 85)] if side == 'left' else [(bus, y + 85), (edge, y + 85)], seed + 50)
        b += line([(bus, 285), (bus, 745)], 160 + x)
    b += line([(492, 515), (557, 515)], 170, head=True)
    b += line([(948, 515), (883, 515)], 171, head=True)
    b += paper_card(560, 435, 320, 160, [('the loop', 34, 900), ('out to paper and back', 20, 400)], 180)
    b += mono('↑ first big piece: one device profile', 64, 394, 12.5, INK, weight=700)
    b += mono('Each seam is a small interface or a file contract, with tests beside it. The map, the rules and the open work: docs/extending.md', 64, 900, 14)
    return svg(1440, 950, b, 'Where things plug in: a device, a way in, a page, a place, a trigger and a way back, each a seam around the loop, which stays the same.')


# ---------------------------------------------------------------------------------------------
# The site: freehand.sh (site/)


def rule(x0: float, x1: float, y: float, seed: int, color: str = GREY, width: float = 8) -> str:
    """A line of type on the screen, drawn as a soft grey bar, a little uneven like the rest."""
    r = random.Random(seed)
    return (f'<path d="M{x0:.1f} {y:.1f} Q{(x0 + x1) / 2:.1f} {y + wobble(r, 0.8):.1f} {x1:.1f} {y + wobble(r, 0.6):.1f}" '
            f'fill="none" stroke="{color}" stroke-width="{width}" stroke-linecap="round"/>')


def device_body() -> str:
    """The hero's drawing, 420 by 540, for device() and the link card. Needs HATCH in defs."""
    b = box(14, 14, 392, 512, 300, stroke=3.2, fill='url(#hatch)')
    b += box(46, 46, 328, 448, 301, stroke=2.4)
    b += rule(74, 250, 92, 1, PENCIL, 12)                           # the proof's title
    rows = [(74, 344), (74, 330), (74, 340), (74, 300), (74, 338), (74, 326), (74, 344), (74, 280), (74, 336), (74, 318), (74, 330), (74, 260)]
    for i, (x0, x1) in enumerate(rows):
        y = 140 + i * 30
        if i == 3:                                                     # a caret: something goes in here
            b += rule(x0, 180, y, 10 + i) + rule(204, x1, y, 20 + i)
            b += line([(184, y + 12), (192, y - 4), (200, y + 12)], 40, stroke=3)
            note = 'make this flow better?'
            size = fit(note, 26, 400, 268)
            b += f'<g transform="rotate(-3 200 {y - 22})">{hand(note, 192, y - 16, size, 400, "middle")}</g>'
        elif i == 5:                                                   # struck through
            b += rule(x0, x1, y, 10 + i) + line([(x0 - 4, y + 1), (x1 + 6, y - 2)], 41, stroke=3)
        elif i == 8:                                                   # a word circled, with a note in the margin
            b += rule(x0, 150, y, 10 + i) + rule(170, 250, y, 30 + i) + rule(270, x1, y, 50 + i)
            b += f'<path d="M166 {y - 12} C 190 {y - 20}, 254 {y - 16}, 256 {y} C 258 {y + 14}, 196 {y + 16}, 170 {y + 10} C 156 {y + 6}, 160 {y - 10}, 180 {y - 13}" fill="none" stroke="{INK}" stroke-width="3" stroke-linecap="round"/>'
        else:
            b += rule(x0, x1, y, 10 + i)
    return b


def device() -> str:
    """The hero: an e-ink device, drawn, with a proof on it and the pen's marks. Never a photo."""
    b = device_body()
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 540" width="420" height="540" role="img" '
            f'aria-label="An e-ink device showing a proof, marked by pen: a caret asking to make it flow better, a line struck through, and a word circled.">'
            f'<defs>{HATCH}{MARK_DEFS}</defs>{b}</svg>\n')


def shell() -> str:
    """The frame for real Supernote screens on the site: a drawn device with a 3:4 hole where the
    screen goes. It sits over the screenshot, so the screen is real and only the device is drawn."""
    w, h, sx, sy, sw = 340, 444, 24, 24, 292
    sh = sw * 4 / 3
    outer = box(6, 6, w - 12, h - 12, 330, stroke=3.2, fill='url(#hatch)')
    hole = f' M{sx} {sy} H{sx + sw} V{sy + sh:.1f} H{sx} Z'
    frame = outer.replace(' Z" fill=', hole + '" fill-rule="evenodd" fill=', 1)
    edge = box(sx, sy, sw, sh, 331, stroke=2.4, fill='none')
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" aria-hidden="true">'
            f'<defs>{HATCH}</defs>{frame}{edge}</svg>\n')


def underline() -> str:
    """The site's link underline: one pen stroke, a little bowed, rising at the end. CSS stretches
    it to each link's width; non-scaling-stroke keeps the line the same weight however long."""
    stroke = line([(2, 6.5), (60, 5), (130, 5.8), (198, 3.2)], 350, stroke=1.6)
    stroke = stroke.replace('<path ', '<path vector-effect="non-scaling-stroke" ', 1)
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 10" preserveAspectRatio="none" '
            f'aria-hidden="true">{stroke}</svg>\n')


def spark(cx: float, cy: float, r: float, solid: bool = True, stroke: float = 3) -> str:
    """Ask Agent's ✦: the plain one, four even points, no nib. It answers; Freehand's nib writes."""
    tips = [(cx, cy - r), (cx + r, cy), (cx, cy + r), (cx - r, cy)]
    d = f'M{tips[0][0]:.1f} {tips[0][1]:.1f}'
    for a, b in zip(tips, tips[1:] + tips[:1]):
        c = (cx + 0.16 * (a[0] + b[0] - 2 * cx), cy + 0.16 * (a[1] + b[1] - 2 * cy))
        d += f' Q{c[0]:.1f} {c[1]:.1f} {b[0]:.1f} {b[1]:.1f}'
    fill = INK if solid else 'none'
    return f'<path d="{d} Z" fill="{fill}" stroke="{INK}" stroke-width="{stroke}" stroke-linejoin="round"/>'


def nav_icons() -> dict[str, str]:
    """The site's links as small drawn pictures, for a phone's header, where the words won't fit in one
    row: the loop, Ask Agent's ✦, a laptop, a plus, a page, and code brackets for GitHub. Each is drawn
    in a 48 box with the same pen as the diagrams, and the header shows it at about 28px."""
    import math
    def sheet(body: str) -> str:
        return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="48" height="48" aria-hidden="true">{body}</svg>\n'
    pen = 2.8
    # the loop: most of a circle, and an arrow at the end of it
    arc = [(24 + 15 * math.cos(math.radians(a)), 24 + 15 * math.sin(math.radians(a))) for a in range(-60, 241, 25)]
    loop_icon = line(arc, 401, head=True, stroke=pen)
    ask_icon = spark(24, 24, 17, solid=False, stroke=pen)
    # start local: a laptop with a prompt on its screen
    laptop = box(9, 10, 30, 22, 403, stroke=pen) + line([(4, 38), (44, 38)], 404, stroke=pen)
    laptop += line([(15, 17), (20, 21), (15, 25)], 405, stroke=pen - 0.4) + line([(23, 26), (31, 26)], 406, stroke=pen - 0.4)
    plus = line([(24, 9), (24, 39)], 407, stroke=pen + 0.4) + line([(9, 24), (39, 24)], 408, stroke=pen + 0.4)
    page = box(12, 6, 24, 36, 409, stroke=pen)
    for i, w in enumerate((16, 12, 15, 9)):
        page += line([(17, 15 + i * 6.5), (17 + w, 15 + i * 6.5)], 410 + i, stroke=pen - 0.8)
    code = line([(16, 14), (6, 24), (16, 34)], 415, stroke=pen) + line([(32, 14), (42, 24), (32, 34)], 416, stroke=pen)
    code += line([(27, 10), (21, 38)], 417, stroke=pen)
    return {name: sheet(body) for name, body in (('loop', loop_icon), ('ask', ask_icon), ('start', laptop),
                                                  ('extend', plus), ('docs', page), ('github', code))}


def robot() -> str:
    """A small robot, for the site's link to what an AI agent should read (llms.txt): a square head
    with an antenna, two eyes and a smile, ears like bolts, and the top of its shoulders. Drawn in a
    48 box with the nav icons' pen, and shown at about 30px."""
    pen = 2.8
    body = line([(24, 12), (24.4, 7)], 431, stroke=pen - 0.4)                        # the antenna
    body += f'<circle cx="24.3" cy="5.2" r="2.4" fill="{INK}"/>'                      # and its bulb
    body += box(9, 12, 30, 21, 432, stroke=pen)                                       # the head
    body += f'<circle cx="18" cy="20.5" r="2.3" fill="{INK}"/><circle cx="30.2" cy="20.2" r="2.3" fill="{INK}"/>'
    body += line([(18.5, 26.5), (24, 28.8), (29.5, 26.2)], 433, stroke=pen - 0.8)     # the smile
    body += line([(5, 19), (5, 26)], 434, stroke=pen) + line([(43, 19), (43, 26)], 435, stroke=pen)  # the ears
    body += line([(24, 33), (24, 37)], 436, stroke=pen - 0.4)                         # the neck
    body += line([(12, 45), (13, 38), (35, 38), (36, 45)], 437, stroke=pen)           # the shoulders
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="48" height="48" aria-hidden="true">{body}</svg>\n'


def ask_device() -> str:
    """Ask Agent on the site: a notebook page with a question lassoed, Claude answering beside it."""
    b = box(14, 14, 792, 472, 310, stroke=3.2, fill='url(#hatch)')
    b += box(44, 44, 732, 412, 311, stroke=2.4)
    # the page: notes written earlier, then the question
    for i, (x0, x1) in enumerate([(78, 300), (78, 440), (78, 380), (78, 420), (78, 250)]):
        b += rule(x0, x1, 92 + i * 30, 60 + i, GREY, 6)
    q1, q2 = "what's the strongest", 'case against this?'
    b += hand(q1, 92, 286, 28) + hand(q2, 92, 322, 28)
    right = 92 + max(text_width(q1, 28), text_width(q2, 28))                    # where the words end
    b += (f'<path d="M78 258 C 130 234, {right + 10:.0f} 236, {right + 24:.0f} 268 C {right + 38:.0f} 300, {right + 20:.0f} 342, {right - 70:.0f} 346 '
          f'C 200 350, 80 348, 72 314 C 66 290, 74 270, 100 258" fill="none" stroke="{INK}" stroke-width="2.4" '
          'stroke-dasharray="8 7" stroke-linecap="round"/>')                      # the lasso, a little open where it began
    b += spark(right + 22, 236, 13, solid=False, stroke=3)                        # the ✦ Ask leaves on the page
    for i, (x0, x1) in enumerate([(78, 420), (78, 350)]):
        b += rule(x0, x1, 384 + i * 30, 70 + i, GREY, 6)
    # the panel beside it
    b += line([(500, 46), (502, 250), (500, 454)], 312, stroke=2.4)
    b += spark(530, 82, 12) + hand('Ask', 550, 92, 28, 700)
    b += box(520, 116, 236, 48, 313, stroke=1.8)
    small = fit(f'{q1} {q2}', 18, 400, 212)
    b += hand(f'{q1} {q2}', 532, 147, small)
    b += mono('The best case against it is', 522, 198, 14, INK)
    b += mono('the cost of keeping it up:', 522, 218, 14, INK)
    for i, x1 in enumerate([748, 724, 742, 690, 616]):
        b += rule(522, x1, 244 + i * 22, 80 + i, GREY, 6)
    b += f'<rect x="626" y="325" width="8" height="14" fill="{INK}"/>'           # still writing
    b += box(520, 392, 236, 44, 314, stroke=1.8)
    b += mono('follow up…', 534, 419, 14)
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 820 500" width="820" height="500" role="img" '
            f'aria-label="An e-ink device on its side. On the notebook page, a handwritten question, what\'s the strongest case against this?, is lassoed, with a ✦ beside it. In a panel beside the page, Claude is answering, with a box below to follow up.">'
            f'<defs>{HATCH}</defs>{b}</svg>\n')


def themed(svg_text: str) -> str:
    """The same drawing, with a stylesheet that swaps each colour for its dark partner when the reader's
    system is dark. An SVG shown as an image (or a CSS background) still answers prefers-color-scheme,
    so the site needs no second copy and no script. The masks' black and white are written short
    (#000, #fff), so they are left alone."""
    rules = ''.join(f'[fill="{light}"]{{fill:{dark}}}[stroke="{light}"]{{stroke:{dark}}}' for light, dark in DARK.items())
    head_end = svg_text.index('>') + 1
    return f'{svg_text[:head_end]}<style>@media (prefers-color-scheme: dark){{{rules}}}</style>{svg_text[head_end:]}'


def favicon() -> str:
    """The small mark, in light ink when the browser is dark."""
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><style>@media (prefers-color-scheme: dark) {{ path {{ fill: {DARK_INK}; stroke: {DARK_INK}; }} }}</style>'
            f'<defs>{MARK_DEFS}</defs>{MARK_SMALL}</svg>\n')


def og(w: int = 1200, h: int = 630) -> str:
    """The card a link shows when it's shared (1200 by 630), or GitHub's social preview (1280 by 640).
    Shown small in a feed, so it's few words and big ones: the drawn device with the pen's marks,
    the wordmark, the tagline, and where to go."""
    dx, dy = (w - 1200) / 2, (h - 630) / 2
    b = f'<rect width="{w}" height="{h}" fill="{PAPER}"/><g transform="translate({dx} {dy})">'
    b += f'<g transform="translate(92 52) rotate(-3 210 270) scale(0.98)">{device_body()}</g>'
    # the wordmark: the nib, and the word standing on it
    b += f'<g transform="translate(562 92) scale(0.92)">{MARK_BODY}</g>'
    size = fit('freehand', 118, 900, 450)
    baseline = 92 + (TIPS[2][1] + 3) * 0.92 - ink_below('freehand', size, 900)
    b += hand('freehand', 684, round(baseline, 1), size, 900)
    # the tagline, two big lines, so it still reads at feed size
    lines = ('keep your pen', 'in the loop.')
    size = min(fit(w, 74, 700, 1200 - 566 - 56) for w in lines)
    for i, words in enumerate(lines):
        b += hand(words, 566, round(318 + i * 82 * size / 74, 1), size, 700)
    b += mono('freehand.sh', 568, 500, 32, INK, weight=600)
    b += mono('Supernote · Google Docs · Claude', 568, 540, 22)
    b += '</g>'
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}">'
            f'<defs>{HATCH}{MARK_DEFS}</defs>{b}</svg>\n')


if __name__ == '__main__':
    out = {
        HERE / 'freehand-mark.svg': mark(),
        HERE / 'freehand-mark-small.svg': mark_small(),
        HERE / 'freehand-wordmark.svg': wordmark(),
        ROOT / 'docs' / 'images' / 'loop.svg': loop(),
        ROOT / 'docs' / 'images' / 'seams.svg': seams(),
        ROOT / 'site' / 'images' / 'loop-mobile.svg': loop_mobile(),
        ROOT / 'site' / 'images' / 'device.svg': device(),
        ROOT / 'site' / 'images' / 'ask.svg': ask_device(),
        ROOT / 'site' / 'images' / 'shell.svg': shell(),
        ROOT / 'site' / 'images' / 'underline.svg': underline(),
        ROOT / 'site' / 'images' / 'robot.svg': robot(),
        ROOT / 'site' / 'favicon.svg': favicon(),
        ROOT / 'site' / 'images' / 'og.svg': og(),
        HERE / 'github-social-preview.svg': og(1280, 640),
    }
    out[ROOT / 'site' / 'images' / 'loop.svg'] = out[ROOT / 'docs' / 'images' / 'loop.svg']
    for name, text in nav_icons().items():
        out[ROOT / 'site' / 'images' / f'nav-{name}.svg'] = text
    out[ROOT / 'site' / 'images' / 'mark.svg'] = out[HERE / 'freehand-mark.svg']
    # The site and its docs follow the reader's light or dark setting, so their pictures carry both.
    # The docs take theirs from site/images too (docs-site/scripts/sync-assets.ts): the seams and the
    # small mark are here for them. The README's copies (docs/images, brand/) stay on white paper:
    # GitHub picks its own theme, which an image can't see. The share card is a fixed picture.
    out[ROOT / 'site' / 'images' / 'seams.svg'] = out[ROOT / 'docs' / 'images' / 'seams.svg']
    out[ROOT / 'site' / 'images' / 'mark-small.svg'] = out[HERE / 'freehand-mark-small.svg']
    for path in list(out):
        if path.parent == ROOT / 'site' / 'images' and path.name != 'og.svg':
            out[path] = themed(out[path])
    # GitHub's dark theme: the same drawing in light ink with no paper, for a <picture> source.
    # The diagrams keep their white sheet, so they read the same in both.
    for name in ('freehand-mark', 'freehand-mark-small', 'freehand-wordmark'):
        out[HERE / f'{name}-dark.svg'] = out[HERE / f'{name}.svg'].replace(f'fill="{PAPER}"', 'fill="none"').replace(INK, DARK_INK)
    for path, text in out.items():
        path.write_text(text)
        print(f'{path.relative_to(ROOT)}  {len(text) // 1024} KB')
