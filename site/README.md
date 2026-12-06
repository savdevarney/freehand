# freehand.sh

For search engines: `robots.txt` names two sitemaps, `sitemap.xml` (the page) and `docs/sitemap-index.xml` (Starlight's, for the docs). The page has a canonical link and a JSON-LD block saying what freehand is and who made it, since other software shares the name.

One static page: `index.html`, `style.css`, and pictures drawn by `brand/draw.py` (run `uv run --script brand/draw.py` after changing a drawing). The page has no build step and no JavaScript. It follows the reader's light or dark setting with a media query; the drawings carry their own dark colours (`brand/README.md`).

The docs at freehand.sh/docs are a separate project, `docs-site/` (Starlight). It builds into `site/docs/`, which is git-ignored, so one upload of `site/` carries the page and the docs.

## The font

The page is set in Sav Hand, Sav DeVarney's handwriting. It isn't in the repo or under its license (`brand/README.md`), so `site/fonts/` is git-ignored and filled at deploy from a local copy in `brand/fonts/`. Without it the page falls back to a system handwriting font, which is fine for working on the page.

## Run it

```bash
npm run site
```

builds the docs into `site/docs/` and serves `site/` at http://localhost:8788: the page at `/`, the docs at `/docs/`. The first run installs the docs' packages (`docs-site/`, about a minute).

## Deploy

Cloudflare Pages, uploaded directly (not built from git, since the font isn't in git):

```bash
npm run site:deploy
```

copies the font into `site/fonts/`, builds the docs, and runs `wrangler pages deploy site --project-name freehand`. `_headers` sets the security headers and caching.

The command pins the Cloudflare account with `CLOUDFLARE_ACCOUNT_ID=094e74ce29f7246eb2cced2787f80294` (the devarney.co account, where the `freehand` Pages project lives). A wrangler login that can see more than one account fails a non-interactive deploy until one is named. The ID is an account identifier, not a secret.

`llms.txt` is written by `npm run docs:generate` from the skills and the docs' own titles, for an AI agent that lands here.

**Visits are counted by Cloudflare Web Analytics.** It is turned on for the `freehand` Pages project in the Cloudflare dashboard (Workers & Pages, the project, Metrics), not in this repo: Cloudflare adds a small script to each page as it serves it, and it sets no cookies. Both policies below name that script's host (`static.cloudflareinsights.com`) and the address it reports to (`cloudflareinsights.com`), and nothing else from outside. If the numbers stop, look in the browser's console for a refused script first.

**The docs have their own Content-Security-Policy.** The page's is strict: no inline script or style. Starlight's pages carry a few small inline scripts, so `/docs/*` replaces the policy (it detaches the page's, then sets its own) with one that allows each of those scripts by hash, `'wasm-unsafe-eval'` for the search, and inline style *attributes* only. The page keeps its policy. The block in `_headers` between `BEGIN docs policy` and `END docs policy` is written by `docs-site/scripts/csp.ts` after every docs build, so after upgrading Starlight, build the docs and commit the new hashes. CI runs `node docs-site/scripts/csp.ts --check`.
