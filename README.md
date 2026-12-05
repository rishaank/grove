# Grove

*Philosophy, one branch at a time.*

Grove is a philosophy reading site: short passages from the great texts with a plain-English note beside each one, guided reading paths, a map of ideas called The Tree, and full-text search over the text collection. It is the rebrand of the site formerly called Pages (thepage-pearl.vercel.app).

## Stack

Plain HTML, CSS and JavaScript. No framework and no build step. `index.html` routes by hash (`#library`, `#read/<id>`, `#tree`, and so on) and `app.js` is the router. Content lives in global data files such as `readings.js`, `reading-paths.js`, `tree-downward.js` and `tree-history.js`. The text collection is in `archive/`, with semantic search data in `semantic-v1/` and the passage ranker in `reranker-v1/`.

## Run it locally

```bash
python3 -m http.server 4173
```

Then open http://localhost:4173.

## Curriculum

Open the curriculum from Paths or follow the learning roadmap in The Tree. See the [curriculum map](docs/CURRICULUM.md) for coverage and authoring details. Run the progression tests with `node --test tests/curriculum.test.cjs`.

## Design

The standard is in [`docs/DESIGN.md`](docs/DESIGN.md) (look and motion) and [`docs/BRAND.md`](docs/BRAND.md) (name, voice, colour, type, logo). Tokens are in `tokens.css`. Brand files (favicons, wordmark, Open Graph image) are in `brand/`.

## Known gap

## Account deployment

Grove’s optional accounts run on the Node.js function at `/api/account`. The static site still works with the simple HTTP server. The sign-in dialog falls back to guest mode when the service is unavailable.

1. Connect a PostgreSQL database to Grove’s Vercel project. Set a server-side `GROVE_DATABASE_URL` (or use the integration’s `DATABASE_URL`) with TLS enabled. Use a separate database or branch for previews.
2. Set `GROVE_ACCOUNT_RATE_SECRET` in Vercel for the same environments. Use a random value of at least 32 characters. You can generate one with `openssl rand -hex 32`. Keep both values out of Git.
3. Run `npm ci` and `npm run accounts:migrate` with the connection string in your environment. The migration is safe to rerun. Deploy and check that `GET /api/account` returns `{"user":null}` in a fresh browser.

Run `npm test` to test the account lifecycle on an isolated PostgreSQL runtime without production credentials. Sign-up uses a username and password, with a one-time recovery code displayed on screen. Signed-in users can sync their saved readings, notebook, reflections, reading settings and curriculum work. Guest import adds missing records and leaves existing account records intact.
