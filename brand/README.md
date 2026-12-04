<picture><source media="(prefers-color-scheme: dark)" srcset="freehand-wordmark-dark.svg"><img src="freehand-wordmark.svg" alt="Freehand" width="280"></picture>

# Freehand on paper

Freehand looks the way its pages do on an e-ink screen: black ink on white paper, drawn by hand.

| File | What it's for |
|---|---|
| `freehand-mark.svg` | The mark: a proof, a page with its corner turned and a proofreader's caret where something goes in. Headers, the site, anywhere 48px or bigger. |
| `freehand-mark-small.svg` | The same page and caret without the lines, for 16 to 40px: favicons, app icons, inline beside text. |
| `freehand-wordmark.svg` | The mark and "freehand" in Sav Hand, with the underline that loops back. The README's title. |
| `*-dark.svg` | Each of the above in light ink with no paper, for GitHub's dark theme (use a `<picture>` with a `prefers-color-scheme: dark` source). |
| `fonts/` | Sav Hand (Regular, Bold, Black), drawn from Sav DeVarney's own handwriting, which `draw.py` reads. It's hers and not part of the repo or its license; ask for a copy if you're changing the diagrams. |
| `draw.py` | Draws every file here and the diagrams in `docs/images/`. Run `uv run --script brand/draw.py` after changing it. |

The mark, the wordmark and the diagrams are under the repo's MIT license like everything else.

## The rules

- **Ink and paper.** `#0a0a0a` on `#ffffff`, and `#4a4a48` for quiet labels. No colour: tone comes from **hatching**, the way a pen would shade.
- **Hatched means paper or the device.** In a diagram, the e-ink device (or the loop itself) is the hatched box, with its words on a white label.
- **Dashed means optional or later.** Ask Agent, "and round again", anything you don't need to start.
- **Drawn, never ruled.** Boxes have corners a little off and edges a little bowed; an arrow is one pen stroke with an open head.
- **Two kinds of words.** Sav Hand for anything a person would write; a monospace for anything a computer would (file names, commands).
- **Wireframes, never screenshots.** Show a device, a page or a screen as a sketch. It never goes out of date and never shows anyone's real pages.

## Making a diagram

Add a function to `draw.py` beside `loop()` and `seams()`, built from `card()`, `paper_card()`, `box()`, `line()`, `hand()` and `mono()`, and write it to `docs/images/`. Handwritten words become outlines, because GitHub shows an SVG as an image, and an image can't load a web font. Give every diagram an `aria-label` that says what it shows, and the same words as its alt text where it's used.
