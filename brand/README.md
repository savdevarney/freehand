<picture><source media="(prefers-color-scheme: dark)" srcset="freehand-wordmark-dark.svg"><img src="freehand-wordmark.svg" alt="Freehand" width="280"></picture>

# Freehand on paper

Freehand looks the way its pages do on an e-ink screen: black ink on white paper, drawn by hand.

| File | What it's for |
|---|---|
| `freehand-mark.svg` | The mark: the writing ✦. Ask Agent's ✦ with its bottom point drawn out into a pen nib, slit and breather hole. A clean outline, coloured in with the same zigzag as Ask Agent's ✦ (rows 0.2 of the half-width). Headers, the site, anywhere 48px or bigger. |
| `freehand-mark-small.svg` | The same ✦ filled solid, for 16 to 40px: favicons, app icons, inline beside text. The slit and hole still read; the colouring in wouldn't. |
| `freehand-wordmark.svg` | The mark and "freehand" in Sav Hand. The README's title. |
| `*-dark.svg` | Each of the above in light ink with no paper, for GitHub's dark theme (use a `<picture>` with a `prefers-color-scheme: dark` source). |
| `fonts/` | Sav Hand (Regular, Bold, Black), drawn from Sav DeVarney's own handwriting, which `draw.py` reads. It's hers and not part of the repo or its license; ask for a copy if you're changing the diagrams. |
| `draw.py` | Draws every file here and the diagrams in `docs/images/`. Run `uv run --script brand/draw.py` after changing it. |

The two marks are one family: Ask Agent keeps the plain ✦ (it answers), and Freehand's ✦ has a nib (it writes).

The mark, the wordmark and the diagrams are under the repo's MIT license like everything else.

## The rules

- **Ink and paper.** `#0a0a0a` on `#ffffff`, and `#4a4a48` for quiet labels. No colour: tone comes from **hatching** or colouring in, the way a pen would shade.
- **Dark is the same page at night.** freehand.sh and its docs follow the reader's system setting: light ink `#f0f0ec` on dark paper `#141413`, `#a3a39e` for quiet labels, and each grey swapped for its partner (`DARK` in `draw.py`). The site's pictures carry both in a small stylesheet of their own, so there's one drawing, not two. There's no switch and no script. The README's pictures stay on white, because GitHub picks its own theme and an image can't see it. Real screens and the photo stay as they are, dimmed a little.
- **Hatched means paper or the device.** In a diagram, the e-ink device (or the loop itself) is the hatched box, with its words on a white label.
- **Dashed means optional or later.** Ask Agent, "and round again", anything you don't need to start.
- **Drawn, never ruled.** Boxes have corners a little off and edges a little bowed; an arrow is one pen stroke with an open head.
- **Two kinds of words.** Sav Hand for anything a person would write; a monospace for anything a computer would (file names, commands).
- **Wireframes, never screenshots.** Show a device, a page or a screen as a sketch. It never goes out of date and never shows anyone's real pages. The one exception is Ask Agent, shown on freehand.sh and in the README with Sav's own Supernote, chosen by her: screens inside a drawn device (`shell()` in `draw.py`), and one photo of the real device, in grey.

## Making a diagram

Add a function to `draw.py` beside `loop()` and `seams()`, built from `card()`, `paper_card()`, `box()`, `line()`, `hand()` and `mono()`, and write it to `docs/images/`. Handwritten words become outlines, because GitHub shows an SVG as an image, and an image can't load a web font. Give every diagram an `aria-label` that says what it shows, and the same words as its alt text where it's used.
