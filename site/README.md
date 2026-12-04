# freehand.sh

One static page: `index.html`, `style.css`, and pictures drawn by `brand/draw.py` (run `uv run --script brand/draw.py` after changing a drawing). No build step and no JavaScript.

## The font

The page is set in Sav Hand, Sav DeVarney's handwriting. It isn't in the repo or under its license (`brand/README.md`), so `site/fonts/` is git-ignored and filled at deploy from a local copy in `brand/fonts/`. Without it the page falls back to a system handwriting font, which is fine for working on the page.

## Run it

```bash
npm run site
```

serves `site/` at http://localhost:8788.

## Deploy

Cloudflare Pages, uploaded directly (not built from git, since the font isn't in git):

```bash
npm run site:deploy
```

copies the font into `site/fonts/` and runs `wrangler pages deploy site --project-name freehand`. `_headers` sets the security headers and caching.
