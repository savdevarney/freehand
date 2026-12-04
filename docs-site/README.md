# The Freehand docs

freehand.sh/docs, built with [Starlight](https://starlight.astro.build) (Astro). They build into `../site/docs/`, next to the landing page, so one upload of `site/` carries both. `npm run site` from the repo's root builds everything and serves it at http://localhost:8788 (the page at `/`, the docs at `/docs/`).

## The shape: Diátaxis

The pages follow [Diátaxis](https://diataxis.fr), four kinds of page for four needs. Put a new page in the one that matches what its reader wants:

| Folder | The reader wants to | A page here |
|---|---|---|
| `src/content/docs/tutorials/` | **learn**, by doing | follows one path to something that works, with no choices, and explains only what that step needs |
| `src/content/docs/how-to/` | **get a job done** | a recipe for someone who already knows what they're after: goal, steps, how to check |
| `src/content/docs/reference/` | **look something up** | facts, in the same order every time, with no teaching or opinion |
| `src/content/docs/explanation/` | **understand** | why it is as it is: ideas, history, trade-offs |

## What is generated

Reference that comes from the code is written by the build, so it can't drift:

| Page | Made from | By |
|---|---|---|
| `reference/commands.md` | `COMMANDS` in `cli/freehand.ts`, and each command's own header notes | `scripts/generate.ts` (committed) |
| `reference/config.md`, `public/schemas/config.json` | the JSON Schema in `cli/config.schema.ts` | `scripts/generate.ts` (committed) |
| `reference/api/` | the TypeScript in `src/` and `cli/`, through TypeDoc | `starlight-typedoc`, on every build (git-ignored) |

`npm run docs:generate` rewrites the committed ones, `npm run docs:check` fails if they're stale, and `npm run check` runs it. Never edit them by hand.

`reference/paper-yml.md` and `reference/settings-json.md` are written by hand, because the code that reads those files checks them field by field and has no schema to make a page from.

## Working on it

```sh
npm --prefix docs-site ci        # once
npm --prefix docs-site run dev   # http://localhost:4321/docs/, with live reload
npm run docs                     # the build `npm run site` does: generate, build, check links
```

- **Links** inside a page start with `/docs/`, because the docs sit at a fixed address. The build fails on one that doesn't resolve.
- **Pictures** come from the repo itself: `scripts/sync-assets.ts` copies the mark from `brand/` and the diagrams from `docs/images/` before every build (git-ignored copies).
- **Style** is `src/styles/freehand.css`, plain CSS: black ink on white, handwriting for titles, a monospace for labels. Sav Hand isn't in the repo: the CSS loads it from `/fonts/`, which `npm run site:fonts` fills at the site's root (`site/README.md`), and falls back to a system handwriting font without it.
- **Content-Security-Policy:** see `site/README.md`. After upgrading Starlight, run `npm run docs` and commit `site/_headers`.
