# Backend

`apps/api` — Node.js, Express 5, TypeScript. Read together with `data-model.md`; the rationale for each decision is in `decisions.md`.

## Current state

- The app is built in `src/app.ts` (`createApp({ repository, dictionaryWords })`); `src/server.ts` keeps `export const app` (so tests can use it without a network port), `serveFrontend` and the `import.meta.main` entry that starts listening only when the file is run directly.
- Implemented endpoints: `GET /api/version` → `{ "name": "api", "version": "0.1.0" }`, `GET /api/search`, pattern list/create/delete, `POST /api/drill/top-up`, `POST /api/attempts`, and `GET /api/stats`.
- In development Node.js runs the TypeScript file directly (`node --watch`); `npm run build` compiles it to `dist/`.
- In production (`npm start` runs `dist/server.js`) Express also serves the built frontend from `apps/web/dist` (`serveFrontend`). Every non-`/api` GET request gets `index.html`. The port comes from `PORT`, then `API_PORT`, then 3001.

## Libraries

- Runtime: Express 5 and `pg` (node-postgres). No ORM, validation library or configuration library.
- Schema changes: plain SQL in numbered files under `apps/api/migrations/`, applied by a small runner in `src/db/migrate.ts` that records applied versions in `schema_migrations`.
- Environment loading locally: Node's built-in `--env-file-if-exists` flag points the dev, seed, reset, `test:db` and `test:e2e` scripts at the root `.env`; no `dotenv`. Render supplies environment variables directly.

## Folder layout

```
apps/api/
  assets/words.txt          bundled 300-word list, one word per line
  migrations/               numbered .sql migrations (001_..., 002_..., ...)
  vitest.config.ts          unit tests (excludes *.db.test.ts)
  vitest.db.config.ts       real-Postgres tests (only *.db.test.ts, sequential)
  src/
    server.ts               entry: export const app, serveFrontend, import.meta.main
    app.ts                  createApp({ repository, dictionaryWords }): Express app
    errors.ts               AppError, error codes and central error-handling middleware
    dictionary.ts           loads and filters words.txt into dictionaryWords; fixed list injectable for tests
    validation.ts           hand-written pure validators per input
    routes/                 version.ts, search.ts, patterns.ts, drill.ts, attempts.ts, stats.ts
    repositories/           types.ts (Repository interface), patterns.ts, attempts.ts, stats.ts
    db/                     pool.ts (lazy pg.Pool), migrate.ts, seed.ts, starterPack.ts
    scripts/                seed.ts, reset.ts (back npm run db:seed / db:reset)
    test/                   fakeRepository.ts, fixed dictionaryWords list, db.ts helper, other fixtures
```

- Keep `export const app`, `serveFrontend` and the `import.meta.main` check in `apps/api/src/server.ts` so tests can import the app without starting a server and production can serve the frontend.
- Node.js runs the `.ts` files directly in development: relative imports use the `.ts` extension, and only erasable TypeScript syntax is allowed (no `enum`, `namespace` or parameter properties).
- `app.ts` builds the whole Express app: all routes including `/api/version`, the 10 KB JSON parser, the error middleware and the `/api` 404. `server.ts` keeps `export const app = createApp({ repository, dictionaryWords })` wired to the Postgres repository and the `dictionaryWords` loaded from `assets/words.txt`.
- The `pg.Pool` in `db/pool.ts` is created lazily on the first query, so importing `app` never opens a database connection and needs no `DATABASE_URL`. `createPostgresPatternsRepository(getPool)` receives the `getPool` thunk and calls it only inside its query methods. Inside `import.meta.main`, `server.ts` validates `DATABASE_URL`, applies migrations, runs the Starter Pack seed routine once, and only then starts listening.
- Route tests call `createApp({ repository, dictionaryWords })` from `app.ts` with a fake repository and a fixed `dictionaryWords` list. The fake mirrors pattern and `attemptId` uniqueness, newest-first ordering, drill top-up, the pattern-to-attempt cascade, and stats grouping/ordering/rounding/untagged counts; production wires `createApp` to the Postgres repositories and the loaded `dictionaryWords`. `createApp` does not take the Starter Pack: `db/starterPack.ts` reads `data/seed.json` and its words are passed to the Postgres repository when it is created in `server.ts`; the fake repository receives a small fixed pack array in tests.
- File paths use `new URL(..., import.meta.url)` so they resolve the same from `src/` and `dist/`: `dictionary.ts` → `../assets/words.txt`, `db/migrate.ts` → `../../migrations/`, `db/starterPack.ts` → `../../../../data/seed.json` (repository root). Nothing is copied by the build.
- `db:reset` (`src/scripts/reset.ts`) resets the separate test branch through `TEST_DATABASE_URL`, never the development database, and fails when `TEST_DATABASE_URL` is missing. It drops the app tables (`DROP TABLE IF EXISTS solve_attempts, word_patterns, app_meta, schema_migrations CASCADE`); migrations run on the next startup, `db:seed` or in the db tests.
- Root `package.json` scripts: `db:seed` and `db:reset` run `node --env-file-if-exists=.env apps/api/src/scripts/<script>.ts`; `test:db` runs `node --env-file-if-exists=.env node_modules/vitest/vitest.mjs run --config apps/api/vitest.db.config.ts`; `test:e2e` runs `npm run db:reset && node --env-file-if-exists=.env node_modules/@playwright/test/cli.js test`. The `apps/api` `dev` script uses `node --env-file-if-exists=../../.env --watch src/server.ts`.

## Layers and rules

- `routes/` handles HTTP: read params, body and query, call a validator, call the injected repository, and send the response. Search matching (mask and letter-pool), result ordering and the 200-result cap live in `routes/search.ts` or a small helper beside it. No SQL in route handlers.
- `validation.ts` holds one pure validator per input (search query, new pattern, attempt, `:id`). Validators normalize values and return either the normalized value or the exact `{ code, message }`; they preserve the documented field order and validation order. No validation library.
- `repositories/` holds all database access behind the `Repository` interface: patterns, attempts and stats, with separate Postgres SQL implementations. Transactions live here: drill top-up and the idempotent attempt insert (the seeding transaction lives in `db/seed.ts`). The planned Smart Review Queue adds its box update inside the attempts repository function so an attempt and its scheduling update stay in one transaction. Race conditions are handled in SQL: `INSERT ... ON CONFLICT ... DO NOTHING RETURNING *` for patterns, attempts and top-up; attempt idempotency also takes a transaction-scoped advisory lock per `attemptId` before lookup and range checks; `DELETE ... WHERE id = $1 RETURNING id` for delete. A delete whose decimal ID exceeds PostgreSQL `int4` maps error `22003` to no row; attempt inserts map foreign-key violation `23503` and out-of-range positive `patternId` (`22003`, or values too large to represent as `int4`) to `404 pattern_not_found`. `created_at` is `timestamptz` and is serialized with `toISOString()` as UTC ISO 8601.
- `db/` owns the pool, the migration runner, the seed routine and reading `data/seed.json`. `pool.ts` creates the `pg.Pool` lazily on the first query; `migrate.ts` applies numbered `.sql` files from `../../migrations/` in order on startup and records them in `schema_migrations`; migrations create tables only. `starterPack.ts` reads `data/seed.json`; `seed.ts` implements the marker rule from the section below.
- The `DictionaryWord` list stays in memory only: `dictionary.ts` loads `assets/words.txt` once at startup via `new URL('../assets/words.txt', import.meta.url)`, normalizes and filters it to uppercase A–Z words of 2–15 letters, and exposes it as `dictionaryWords` (`string[]`), injected as a small fixed list in tests. The bundled file is a simple 300-word project list (one word per line), not the full ENABLE dictionary.
- Errors: handlers raise `AppError` with a documented code and status; the central error middleware converts it to `{ error: { code, message } }`, maps JSON body-parser failures (`entity.parse.failed` to `400 invalid_request`, `entity.too.large` to `413 payload_too_large`), returns `404 not_found` for unknown `/api` routes, and turns anything unexpected into `500 internal_error` without leaking stack traces. Express 5 forwards async errors to it.
- Request bodies use the JSON parser with a 10 KB limit; unknown body fields and unknown query parameters are ignored; a client-supplied `length` is ignored.

## Testing

- Unit and Supertest tests live next to the code (`*.test.ts`) and use `createApp` with the in-memory fake repository and a fixed injected `dictionaryWords` list. `apps/api/vitest.config.ts` excludes `*.db.test.ts` from `npm run test`.
- Real-Postgres tests are named `*.db.test.ts` and run only through `npm run test:db`, using `apps/api/vitest.db.config.ts` (`root` = `apps/api`, only `src/**/*.db.test.ts`, sequential because they share one test database). `*.db.test.ts` and the `src/test/db.ts` helper read `process.env.TEST_DATABASE_URL` directly; a missing value fails the run instead of skipping. `useTestDatabase()` applies migrations in `beforeAll`, truncates `solve_attempts, word_patterns, app_meta` with `RESTART IDENTITY CASCADE` before every test (`schema_migrations` is kept), and closes the pool in `afterAll`, so tests do not depend on order. The job verifies restart survival, cascade delete, simultaneous attempts with one `attemptId`, the top-up transaction, the Starter Pack marker, and stats aggregation/order/rounding plus deletion from stats (`src/repositories/stats.db.test.ts`).
- Playwright runs against the test branch, never the development database: `playwright.config.ts` requires `TEST_DATABASE_URL` (fails when missing) and passes it to the API `webServer` as `DATABASE_URL` with `reuseExistingServer: false`, so the API always starts against the test DB. The web server may be reused locally (`reuseExistingServer: !isCI`), but not in CI. E2E tests are serialized (`fullyParallel: false`, `workers: 1`) because they share and mutate one test database. The root `test:e2e` script runs `npm run db:reset` first and loads `.env` with `node --env-file-if-exists=.env`. Stop any API dev server before running e2e so the API port is free.

## API endpoints

`Implemented` means the endpoint exists in the code today. `Planned` means the contract is decided but the endpoint is part of the remaining MVP implementation.

| Method | Path | Description | Response | Status |
| --- | --- | --- | --- | --- |
| GET | `/api/version` | API name and version | `200 { name, version }` | Implemented |
| GET | `/api/search` | Search dictionary words by mask and/or letter pool | `200 { words, truncated }`; `400 invalid_query` | Implemented |
| GET | `/api/patterns` | List the saved deck | `200 { patterns: WordPattern[] }`; `500 internal_error` | Implemented |
| POST | `/api/patterns` | Save a word to the deck | `201 { pattern: WordPattern }`; `400 invalid_word / invalid_clue_note / invalid_tag`; `409 duplicate_word` | Implemented |
| DELETE | `/api/patterns/:id` | Delete a saved word | `204`; `400 invalid_request`; `404 pattern_not_found`; `500 internal_error` | Implemented |
| POST | `/api/drill/top-up` | Insert missing Starter Pack words when the deck has fewer than five | `201 { added: WordPattern[] }`; `400 invalid_request`; `413 payload_too_large`; `500 internal_error` | Implemented |
| POST | `/api/attempts` | Record one drill answer idempotently | `201 { attempt: SolveAttempt }`; `200 { attempt }` for a repeated `attemptId`; `400 invalid_request / invalid_attempt`; `404 pattern_not_found`; `413 payload_too_large`; `500 internal_error` | Implemented |
| GET | `/api/stats` | Aggregated accuracy and solve time | `200 { byLength, byTag, mostMissed, untaggedWords }`; `500 internal_error` | Implemented |

## API rules

### General conventions

- All routes live under `/api` and return JSON. Success responses wrap their data under a named field (see the endpoints table); `DELETE` returns `204` with no body. Errors use `{ error: { code, message } }` with the documented enum: `invalid_request`, `invalid_query`, `invalid_word`, `invalid_clue_note`, `invalid_tag`, `invalid_attempt`, `pattern_not_found`, `not_found`, `duplicate_word`, `payload_too_large`, `internal_error`.
- Status codes: `400` invalid input, `404` missing pattern or unknown route, `409` duplicate normalized word, `413` body over 10 KB, `500` unexpected failure.
- Request bodies are JSON of at most 10 KB. A larger body returns `413 payload_too_large` and creates nothing. Malformed JSON or a body that is not a JSON object returns `400 invalid_request`. An empty body, including one sent with `Content-Type: application/json`, also returns `400 invalid_request` on routes that require an object body (`POST /api/patterns`, `POST /api/attempts`); `POST /api/drill/top-up` requires no body and accepts an empty JSON body like an absent one. Unknown body fields and unknown query parameters are ignored; a client-supplied `length` is ignored.
- Field codes win: a missing field, wrong value type or invalid value for a known body field returns that field's own code (`invalid_word`, `invalid_clue_note`, `invalid_tag`, `invalid_attempt`) and never `invalid_request`. `invalid_request` covers malformed JSON, a body that is not an ordinary object (including an absent or empty body on routes that require an object body, even when `Content-Type: application/json`), and a `:id` that does not match `/^[1-9]\d*$/`. An empty object is an object, so missing fields return their own field code. Unknown routes return `404 not_found`.
- Ordering: deck newest first (`createdAt` descending, then `id` descending); search by length ascending, then A–Z; `byLength` ascending; `byTag` A–Z; `mostMissed` by `unsolvedCount` descending, then `lastAttemptAt` descending, then `patternId` ascending.
- Rounding: `accuracy` rounded to three decimals; `averageSolveTimeMs` rounded to the nearest integer; `lastAttemptAt` is the latest attempt of any result.
- API contracts and validation rules are mirrored in `apps/web/src/api.ts` types; planned endpoints follow the same conventions.

### Search — `GET /api/search?mask=...&letters=...`

- Input is normalized to uppercase A–Z with every `\s` whitespace character ignored. A Mask may contain only ASCII letters and `_`; a Letter Pool only ASCII letters, checked before uppercasing so a non-ASCII letter cannot grow into ASCII letters. Invalid characters, more than 15 mask positions or more than 15 pool letters, and both fields empty/whitespace return `400 invalid_query`. A repeated or non-string `mask`/`letters` query parameter returns `400 invalid_query`; unknown query parameters are ignored.
- Search input is only bounded above: after spaces are ignored, 1–15 mask positions or pool letters are valid. A 1-character Mask or Letter Pool is accepted and matches no 2–15-letter `DictionaryWord`, returning `200 { words: [], truncated: false }` (the 2–15 range is a word-length rule, not a query-length rule). The Solver checks characters first, then `> 15`, and sends no request for empty input.
- At least one of Mask or Letter Pool is required. If both are supplied, both constraints apply; if only one has non-whitespace input, only that constraint applies.
- A Mask matches words of exactly its length with fixed letters in position. A Letter Pool matches any word formed from a subset of the letters, using each letter no more than its available count (not every pool letter must be used).
- Results are uppercase `DictionaryWord`s ordered by length ascending, then A–Z. The cap is 200: when more than 200 words match, return the first 200 with `truncated: true`; otherwise `truncated: false`.

### Saved patterns — `GET /api/patterns`, `POST /api/patterns`, `DELETE /api/patterns/:id`

- `GET /api/patterns` returns all saved `WordPattern`s newest first (`createdAt` desc, then `id` desc) as `{ patterns }`. Unsaved `DictionaryWord`s are never included.
- `POST /api/patterns` validates in order `word`, then `clueNote`, then `tag`; the first failing check decides the error code. `word` is trimmed and normalized to uppercase A–Z, 2–15 letters, no internal spaces; empty or invalid → `400 invalid_word`. For `clueNote` and `tag`, a missing field, an explicit `null`, a blank string or a whitespace string all mean no value and are stored as `null`; any other non-string value returns that field's code. `clueNote` is trimmed, at most 280 characters, too long → `400 invalid_clue_note`. `tag` is trimmed and lowercased, otherwise 1–30 characters matching `^[a-z0-9]+(?:-[a-z0-9]+)*$`, invalid → `400 invalid_tag`. The insert uses `INSERT ... ON CONFLICT (word) DO NOTHING RETURNING *`: one returned row → `201 { pattern }` with server-generated `id`, derived `length` and `createdAt`; 0 rows mean the normalized word is already saved → `409 duplicate_word` and creates nothing (overlapping saves: exactly one `201`, the other `409`).
- `DELETE /api/patterns/:id` requires `:id` to match `/^[1-9]\d*$/`, otherwise `400 invalid_request`. It runs `DELETE ... WHERE id = $1 RETURNING id` and cascades to the pattern's `SolveAttempt`s: one returned row → `204` with no body; no row → `404 pattern_not_found`. A valid decimal ID above PostgreSQL's `int4` range maps to `404 pattern_not_found` (including Postgres error `22003`). Overlapping deletes of the same word yield one `204` and one `404`. Deleting removes the word's attempts from stats and Most-Missed Words.

### Drill top-up — `POST /api/drill/top-up`

- No body is required, including an empty body sent with `Content-Type: application/json`. In one transaction, read the current deck, choose Starter Pack words from `data/seed.json` whose normalized word is not already in the deck, in file order, until the deck has five words or the pack has no unused entries, and insert them with `INSERT ... ON CONFLICT (word) DO NOTHING RETURNING *`. Return `201 { added }` with only the rows returned by `RETURNING`.
- If the deck already has five or more words, insert nothing and return `201 { added: [] }`. Overlapping top-ups create no duplicate `WordPattern`s: `ON CONFLICT (word) DO NOTHING` makes the second request skip conflicting rows, and each response lists only the words it inserted. No advisory lock is used. A re-added word gets a new `id`; its deleted `SolveAttempt`s are not restored. An unexpected failure returns `500 internal_error` and inserts no rows.

### Attempts — `POST /api/attempts`

- Validate every field first. Malformed JSON, a non-object body, an absent body or an empty body (even with `Content-Type: application/json`) returns `400 invalid_request`; an empty object is an object, so `{}` reaches field validation and the first failing field returns `400 invalid_attempt`:
  - `attemptId`: string, 1–64 characters, matching `^[A-Za-z0-9-]+$`.
  - `patternId`: positive integer.
  - `solved`: boolean (trusted from the client, stored as sent).
  - `solveTimeMs`: integer from 0 through 600000.
  - `mode`: `mask` or `anagram`.
  - `prompt`: non-whitespace-only string of at most 60 characters, stored verbatim.
- After validation, begin a transaction and take a transaction-scoped advisory lock keyed by `attemptId` before looking up an existing row or checking the `patternId` range. This serializes the whole idempotency decision for that key, including requests whose positive `patternId` is too large to participate in the unique-insert conflict path. If an attempt exists, commit and return `200 { attempt }` even if other valid fields differ; the supplied `patternId` is not looked up again. Do not return an existing attempt when validation fails.
- For a new `attemptId`, insert with `INSERT ... ON CONFLICT (attempt_id) DO NOTHING RETURNING *`, with server-generated `id` and UTC `createdAt`. One returned row → `201 { attempt }`. No row (a writer that does not take the advisory lock inserted the same key) → select the existing attempt and return `200 { attempt }`. An unknown `patternId`, including a pattern deleted before the insert, raises Postgres foreign-key violation `23503` → `404 pattern_not_found`; an out-of-`int4` positive `patternId` also maps to `404 pattern_not_found` (`22003`, with values that stringify outside PostgreSQL's numeric range guarded before the query). Both cases create no attempt; no separate pattern pre-check is needed. Concurrent requests serialized on the same `attemptId` create at most one row and a duplicate returns that attempt.
- Attempts are immutable: `PATCH` or `DELETE` on `/api/attempts` or an attempt route returns `404 not_found`. An unexpected failure returns `500 internal_error` and creates no attempt.

### Stats — `GET /api/stats`

- Returns `200 { byLength, byTag, mostMissed, untaggedWords }` directly. No request body or query parameters are required; unknown query parameters are ignored and other methods on `/api/stats` fall through to `404 not_found`. Unexpected repository failures return `500 internal_error`.
- `repositories/stats.ts` (`createPostgresStatsRepository`) runs four sequential read-only SELECT queries without a transaction: attempts joined to `word_patterns` grouped by derived `length(p.word)` (ascending), grouped by `p.tag` with `WHERE p.tag IS NOT NULL` and `ORDER BY p.tag COLLATE "C" ASC` (ASCII/code-unit order independent of database locale), Most-Missed words with `HAVING COUNT(*) FILTER (WHERE NOT a.solved) > 0` ordered by `unsolved_count DESC, last_attempt_at DESC, p.id ASC LIMIT 10`, and the count of saved patterns with `tag IS NULL` for `untaggedWords` (whether or not they have attempts). Groups with no attempts are omitted, so an empty deck or no attempts returns empty arrays and `untaggedWords` as the saved untagged count.
- SQL returns raw attempt/solved counts and `COALESCE(SUM(a.solve_time_ms) FILTER (WHERE a.solved), 0)`; both this repository and the fake repository pass those totals through the shared pure `toStatsGroup()` helper so rounding cannot drift: `accuracy = Math.round((solved * 1000) / attempts) / 1000` (three decimals) and `averageSolveTimeMs = Math.round(solvedTimeSum / solved)` (nearest integer, or `null` when `solved` is 0). No SQL `ROUND` is used. `lastAttemptAt` is the latest attempt of any result (solved or unsolved), serialized as UTC ISO 8601 with `toISOString()`. The fake performs the same grouping, code-unit Tag ordering, Most-Missed ranking/limit and untagged count. Deleting a pattern cascades to its attempts, so they disappear from every group and Most-Missed on the next request.
- Covered by `repositories/stats.test.ts`, `routes/stats.test.ts` (through `createApp` and the fake repository) and `repositories/stats.db.test.ts` against real Postgres (rounding edge cases, Tag `COLLATE "C"` ordering and deletion).

### Seeding and database commands

- A fresh database is one without the `app_meta` marker `starter_pack_seeded`, not one with empty tables. On a fresh database, startup applies migrations and then runs the seed routine once: in a transaction it inserts the 15–20 Starter Pack words from `data/seed.json` (ignoring the file's sample `attempts` and timestamps) and sets the marker. When the marker is present, startup inserts nothing; the API ignores client-supplied timestamps and generates `id`, `createdAt` and derived `length`.
- `db/seed.ts` implements `initializeDatabase(pool)` as migrations first, then seeding in one transaction. The transaction claims the marker with `INSERT INTO app_meta (key) VALUES ('starter_pack_seeded') ON CONFLICT (key) DO NOTHING RETURNING key`; no returned row skips. Otherwise it inserts each file word with `INSERT INTO word_patterns ... ON CONFLICT (word) DO NOTHING RETURNING id` and counts the returned rows. Any error rolls back both the marker and all inserted words.
- `npm run db:seed` runs the same routine as startup, including applying migrations first so it works directly after `db:reset`. It is safe to run twice, prints exactly `Starter Pack seeded: N patterns.` after inserting `N` words (the number of rows actually inserted), or `Starter Pack already seeded: skipped.` when the marker is present, and exits 0 in both cases. Deleting every `WordPattern` does not clear the marker, so neither startup nor the next `db:seed` reseeds.
