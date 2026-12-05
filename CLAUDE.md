# Grove

Philosophy reading site (formerly "Pages"). Plain HTML, CSS and JavaScript: no framework, no build step. Deployed on Vercel from `main` (project `grove`). Share link: https://readgrove.vercel.app

## Read first

1. [`docs/DESIGN.md`](docs/DESIGN.md): the visual and motion standard (ambient light, glass, cards, spring motion, page structure). This is the reference look. Don't flatten it.
2. [`docs/BRAND.md`](docs/BRAND.md): name, voice, colour, type, logo.

The brand kit's older `ANTI-SLOP.md` (motion under 300ms, no glass or glows) is superseded by `docs/DESIGN.md`. Its writing rules still apply and are repeated in `DESIGN.md` §9.

## How the site fits together

- `index.html`: every view as a section, plus the inline wordmark symbol and the reading-row template.
- `app.js`: the hash router (`route()`), Home (`renderHome`), Library (`renderExplore`, `renderLibrary`), reader, saved, nav pill, ambient light, tilt, rail drag, dialog backdrop closing.
- Data globals: `readings.js`, `reading-paths.js` (+ `path-lessons.js`, `path-contexts.js`, `path-reflections.js`), `questions.js`, `glossary.js`, `tree-topics.js`, `tree-lessons.js`, `tree-history.js`, `tree-downward.js` (`ideaGroups`, plus `ideaMap`, the Tree page). Don't change reading content; change how it's shown.
- Adding an idea to a Tree branch is data only: the map lays itself out. Adding a branch also needs its colour token in `tokens.css` and `docs/BRAND.md`, its place in `colors` and `sides` (`tree-downward.js`), `branchColors` (`tree-history.js`), and an angle and tint for the Home teaser (`drawTeaser()` in `app.js`).
- `archive.js` + `archive/`: full-text search over the text collection. `semantic-search.mjs` + `semantic-v1/` and `passage-reranker.mjs` + `reranker-v1/` run in workers.
- `idea-tree-atlas.js`: routes `#tree/...` to the map, the timeline (`#tree/history`) or the five-step lessons.
- Styles: `tokens.css`, `styles.css`, `study-tools.css`, `tree-downward.css`, `tree-history.css`, `idea-tree-expanded.css`.

Hash routes are shared links; keep them stable. `#home` (or no hash) is Home and `#library` is the Library.

## Working on it

- Run locally: `python3 -m http.server 4173`, then open http://localhost:4173.
- After changing CSS or JS, bump the `?v=grove-N` query on every asset in `index.html` so returning visitors get the new files.
- Check every route at 1440px and 390px for console errors and horizontal scrolling before pushing.
- `semantic-v1/passages.bin.gz` is stored as two parts (`.0`, `.1`) so no file is over about 7MB; `semantic-search.mjs` joins them. Pushes of more than about 10MB at once tend to fail from this network, so split very large changes.
- Account routes use the Vercel function at `/api/account` and PostgreSQL. See README for provisioning and migration.
- Commit as Rishaan Kotian <rishaan.kotian@gmail.com>, with no Claude attribution.
