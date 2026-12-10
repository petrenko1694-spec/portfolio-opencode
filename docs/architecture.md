# Architecture

This file records **how** the application is built and **why**. Keep it short and up to date: AI agents read it before every task (it is loaded automatically through `opencode.jsonc`), and so will anyone who reviews your project.

## Provided infrastructure

The starter contains infrastructure only, with no product features.

| Part | Location | Technology |
| --- | --- | --- |
| Frontend | `apps/web` | React 19, TypeScript, Vite, Tailwind CSS 4 |
| Backend | `apps/api` | Node.js, Express 5, TypeScript |
| Unit tests | `apps/*/src/**/*.test.ts(x)` | Vitest, React Testing Library, Supertest |
| End-to-end tests | `e2e/` | Playwright |
| Workspace | root `package.json` | npm workspaces |

### Frontend (`apps/web`)

- `src/main.tsx` renders `src/App.tsx`, the starter page.
- `src/api.ts` contains the functions that call the backend.
- Styling uses Tailwind utility classes (`src/index.css` imports Tailwind).

### Backend (`apps/api`)

- The whole API is in `src/server.ts`. It exports the Express `app` (so tests can use it without a network port) and starts listening only when the file is run directly.
- One endpoint exists: `GET /api/version` → `{ "name": "api", "version": "0.1.0" }`.
- In development Node.js runs the TypeScript file directly (`node --watch`); `npm run build` compiles it to `dist/`.
- In production (`npm start` runs `dist/server.js`) Express also serves the built frontend from `apps/web/dist` (`serveFrontend`). Every non-`/api` GET request gets `index.html`. The port comes from `PORT`, then `API_PORT`, then 3001.

## How the applications communicate

```
Browser ──► Vite dev server (localhost:5173) ──/api/*──► Express (localhost:3001)
```

- The frontend uses relative URLs such as `fetch('/api/version')`.
- In development, the Vite proxy (`apps/web/vite.config.ts`) forwards every `/api/*` request to Express. The browser sees a single origin, so no CORS setup is needed.
- Ports can be changed with the `API_PORT` and `WEB_PORT` environment variables.
- In production there is no Vite: Express serves the frontend and the API from the same origin, so relative `/api` URLs keep working and still no CORS is needed. The whole application deploys as one Node.js web service (build: `npm run build`, start: `npm start`).

## Decisions intentionally left open

The decisions recorded below cover storage, hosting, authentication, API design, backend structure and the MVP data/API contracts. These decisions are still open:

- **Frontend structure** — page components and folder layout.
- **State management** — React state and props first; add more only if needed.
- **Validation** — hand-written checks or a validation library.
- **ENABLE attribution text** — the exact wording and placement of the word-list attribution.

## How to document a decision

Add a short entry for every significant decision: new endpoints, data model, storage, dependencies, folder structure. Newest first.

```markdown
### YYYY-MM-DD — Short title

- **Context:** What problem or requirement led to this decision?
- **Decision:** What did you choose?
- **Alternatives:** What else did you consider, and why not?
- **Consequences:** What becomes easier or harder?
```

Also keep the "API endpoints" section up to date.

## API endpoints

`Implemented` means the endpoint exists in the code today. `Planned` means the contract is decided but the endpoint is part of the MVP implementation.

| Method | Path | Description | Response | Status |
| --- | --- | --- | --- | --- |
| GET | `/api/version` | API name and version | `200 { name, version }` | Implemented |
| GET | `/api/search` | Search dictionary words by mask and/or letter pool | `200 { words, truncated }`; `400 invalid_query` | Planned |
| GET | `/api/patterns` | List the saved deck | `200 { patterns: WordPattern[] }`; `500 internal_error` | Planned |
| POST | `/api/patterns` | Save a word to the deck | `201 { pattern: WordPattern }`; `400 invalid_word / invalid_clue_note / invalid_tag`; `409 duplicate_word` | Planned |
| DELETE | `/api/patterns/:id` | Delete a saved word | `204`; `400 invalid_request`; `404 pattern_not_found` | Planned |
| POST | `/api/drill/top-up` | Insert missing Starter Pack words when the deck has fewer than five | `201 { added: WordPattern[] }`; `500 internal_error` | Planned |
| POST | `/api/attempts` | Record one drill answer idempotently | `201 { attempt: SolveAttempt }`; `200 { attempt }` for a repeated `attemptId`; `400 invalid_attempt`; `404 pattern_not_found` | Planned |
| GET | `/api/stats` | Aggregated accuracy and solve time | `200 { byLength, byTag, mostMissed, untaggedWords }`; `500 internal_error` | Planned |

## Decision log

### 2026-12-10 — QA contract fixes: field codes, truncation flag, read-only word, untagged count, seed output, delete warning, test layers

- **Context:** A strict QA pass on `docs/requirements.md` found seven contradictions, some of them with this file: one bad input could return both `invalid_request` and a field code; `/api/search` could not tell the client it had truncated the list; the save form both had and did not have an editable word; the Stats view needed untagged-word data it never fetched; `db:seed`, "fresh database" and "reports a skip" were never defined; this file required a delete warning the requirements never asked for; and the core persistence claims were verified only against a fake.
- **Decision:**
  - **Field codes win.** A missing field, a wrong value type or an invalid value for a known request field returns `invalid_word`, `invalid_clue_note`, `invalid_tag` or `invalid_attempt`. `invalid_request` covers only malformed JSON, a body that is not a JSON object, and a `:id` that is not a positive integer.
  - **Search returns `{ words, truncated }`.** `truncated` is `true` when more than 200 words matched; the Solver shows `Showing the first 200 words.` only then.
  - **The save form's word is read-only.** Only Clue Note and Tag are inputs; the API still validates `word` for non-UI callers, and the UI can only save search results, so `Enter a word of 2–15 letters.` leaves the contract.
  - **Stats return `untaggedWords`.** The count of saved patterns with `tag` null drives the untagged-words note without a second request. The note shows only when the charts are shown, never in the no-attempts empty state.
  - **Seeding follows guide §3.6.** A fresh database is one without the `app_meta` marker `starter_pack_seeded`, not one with empty tables. Startup seeds once; `npm run db:seed` runs the same routine, is safe twice, and prints `Starter Pack seeded: N patterns.` or `Starter Pack already seeded: skipped.`, exiting 0 in both cases.
  - **The delete dialog warns.** Accessible name `Delete <WORD>?` and text `This also deletes its drill attempts and their stats.`, which satisfies this file's earlier consequence that the UI must state the side effect.
  - **Real-Postgres invariants get a required suite.** `npm run test:db` with `TEST_DATABASE_URL` is required rather than optional and covers restart survival, the cascade delete, two simultaneous attempts with one `attemptId`, the top-up transaction and the seed marker. Playwright runs against a separate database branch reset by `npm run db:reset` and never the development database. A missing `TEST_DATABASE_URL` fails the command instead of skipping.
- **Alternatives:** `invalid_request` for every wrong type — rejected because the UI copy is per field and every field would need a second code path; showing the truncation note whenever 200 words arrive — rejected because it is wrong for an exact-200 match; an editable word input — rejected because it lets the UI create words that never came from a search; the Stats view fetching the deck — rejected because two requests and a partial-failure rule are too much for one boolean; seeding only by hand — rejected because Render Free has no shell; dropping the delete warning — rejected because it hides a destructive side effect; optional database tests — rejected because the MVP's central promise would then be proven only against a fake.
- **Consequences:** Two envelopes grow by one field and the search contract is exactly testable. `invalid_request` narrows to structural failures, so route tests assert one code per field. The save form loses a validation path and a copy string. `npm run test:db`, `npm run db:reset`, a `TEST_DATABASE_URL` secret and a second Neon branch become part of CI. Supersedes the earlier entries it changes: "Uniform response envelopes", "Solver search and dictionary contract", "API and error conventions", "Stats definitions", "Test repository seam and test-only database", "Starter Pack seeding: once, idempotent, permanent deletion", and the optional-`TEST_DATABASE_URL` sentence in "Configuration and secrets".

### 2026-12-10 — Uniform response envelopes

- **Context:** The contract mixed bare resources (`GET /api/patterns` returned an array, `POST /api/patterns` returned the object) with wrapped ones (`{ words }`, `{ attempt }`, `{ added }`, stats). Every client call and test had to remember which shape an endpoint used, and bare arrays cannot gain fields such as a truncation flag.
- **Decision:** Every success response wraps its data under a key named after the data: `{ words }`, `{ patterns }`, `{ pattern }`, `{ added }`, `{ attempt }`; stats and version keep their named fields. `DELETE` returns `204` with no body; errors keep `{ error: { code, message } }`.
- **Alternatives:** Bare resources everywhere — rejected because stats and version are multi-field objects and a bare array cannot carry extra metadata; keep the documented mix — rejected because it makes every call shape-specific for no benefit.
- **Consequences:** One rule for all endpoints. Adding a field is backward compatible. `apps/web/src/api.ts` mirrors the wrappers; tests assert one shape style.

### 2026-12-10 — Views live in the URL hash

- **Context:** The header switches between four views, but nothing defined reload, Back/Forward or deep links, and frontend routing was left open.
- **Decision:** Store the active view in `location.hash` (`#solver`, `#deck`, `#practice`, `#stats`). Solver is the default and an unknown hash opens Solver. The app listens for `hashchange`; no router library is added.
- **Alternatives:** React Router — rejected because four views do not need a dependency; no URL state — rejected because reload and Back would always land on Solver; History API — rejected because the hash is simpler and needs no server rewrite.
- **Consequences:** Reload, Back and Forward preserve the view, and tests can navigate by setting the hash. The hash never reaches the server, so serving `index.html` for non-API GETs is enough.

### 2026-12-10 — Test repository seam and test-only database

- **Context:** Route tests need storage without a shared network database, while migrations and SQL aggregates need real Postgres behaviour. The storage decision left the test strategy open.
- **Decision:** Route handlers take an injected repository. Unit and Supertest tests use an in-memory fake repository; SQL and migration integration tests run against a test branch configured by `TEST_DATABASE_URL` and are skipped when it is unset. Tests read the dictionary fixture and `data/seed.json` from files.
- **Alternatives:** Use Neon for every test — rejected because it is slow and writes to shared data; SQLite as a stand-in — rejected because its SQL, constraints and timestamps differ.
- **Consequences:** Fast route tests and honest SQL tests when a test database is configured. The fake must mirror the uniqueness of `word` and `attempt_id`. CI only needs the optional `TEST_DATABASE_URL` secret for the integration suite.

### 2026-12-10 — Drill top-up endpoint

- **Context:** The Drill Session is client-side and question selection happens in React, but the Starter Pack lives in a server file. Nothing in the API let the client insert missing Starter Pack words, so a short deck could not produce their `patternId`s.
- **Decision:** Add `POST /api/drill/top-up`. In one transaction it inserts Starter Pack words from `data/seed.json` whose normalized word is not already in the deck, in file order, until the deck has five words or no unused entries remain. It returns `201 { added: WordPattern[] }` with only the inserted rows. The client then reloads `GET /api/patterns` and builds the Drill Session from the deck. No body is required and no random choice happens on the server.
- **Alternatives:** Client-side bulk save (`GET /api/starter-pack` + `POST /api/patterns/bulk`) — rejected because it exposes the pack to the browser and needs two endpoints; server builds the whole drill — rejected because it moves selection and prompt randomness to the server and reverses the client-side Drill Session decision; seeding extra words on every start — rejected because it would resurrect deleted words.
- **Consequences:** The "enough words" rule lives in one place and is testable with an injected database. The unique normalized word constraint makes overlapping top-ups safe. The client makes one extra round trip before a short drill starts.

### 2026-12-10 — QA contract fixes: MVP decisions locked

- **Context:** A strict QA review of the requirements found ambiguous or untestable acceptance criteria and contradictions with this file: multi-tag versus one tag, missing `mode`, `prompt` and `attemptId` columns, an undecided dictionary, an undecided Starter Pack source, no idempotency for submissions, no prompt algorithm, and inconsistent ordering and rounding.
- **Decision:**
  - Bundle the ENABLE word list, 2–15 letters, and inject a small fixed dictionary in tests. Show attribution.
  - Store the Starter Pack in `data/seed.json`; seed once with the `app_meta` marker; drill top-up reads the file, skips words already in the deck, and inserts the rest in one transaction.
  - One nullable `tag` per `WordPattern`; no Related Words.
  - `solve_attempts` gets a unique client `attempt_id`, plus `mode` and `prompt`; a repeated `attemptId` returns the existing attempt with `200`. `solved` is client-computed and trusted.
  - Drill selection is random 5 with an injected RNG; mode is random; prompts are uppercase letters separated by spaces, Mask hides `max(1, floor(length/2))` positions chosen with the injected RNG, anagram must differ, and Mask is the fallback when it cannot.
  - Search runs on an explicit **Search** button, not live; empty input sends no request; the latest request wins.
  - Fixed error codes, response envelopes, ordering, rounding and copy; Stats keeps both charts (accuracy bar plus average time text) and Most-Missed; Related Words and multi-tag are out of scope; limits are 15/30/60.
- **Alternatives:** Keep multi-tag and Related Words — rejected because they add validation, schema and stats complexity without feeding the drill; live search — rejected because it adds race handling for little value; client-only duplicate guard — rejected because a timeout retry or second tab can still duplicate; deterministic prompts — rejected because the drill becomes predictable; storing the Starter Pack only as seeded rows — rejected because deleted words could not be topped up.
- **Consequences:** The schema and API are stable enough to test: one tag column, three attempt columns, one idempotency key. The client owns correctness and timing, which is acceptable for a single-player app. The 15/30/60 limits keep the dictionary, prompts and layout small. Stats are simpler but still show both dimensions. Any later move to multi-tag or Related Words needs a migration and new acceptance criteria.

### 2026-12-10 — Storage: Neon Postgres Free

- **Context:** The MVP must persist the saved deck (`WordPattern`), drill results (`SolveAttempt`) and stats across restarts and deploys. The app is single-user with two small relational tables, but the planned Smart Review Queue will later add `box_level` and `next_review_at` and needs dates that survive between sessions. Render Free has an ephemeral filesystem, so a SQLite or JSON file there would be lost on spin-down, restart or redeploy. The read-only dictionary is different: it is static and belongs in Express memory.
- **Decision:** Store `WordPattern` and `SolveAttempt` in Neon Postgres (Free plan). Connect with a pooled `DATABASE_URL` supplied as an environment variable. Keep `DictionaryWord` data in memory only, loaded from the static word list at startup. Do not add a `users` table or user-specific columns.
- **Alternatives:** In-memory first and Neon later — rejected because deck, attempts and stats would disappear and the planned due queue could not work across days; SQLite + Render persistent disk — rejected for this decision because the disk requires a paid Render service, although it is the simpler alternative if the project is allowed to pay; JSON file — rejected because it has no transactions or aggregation and has the same ephemeral problem on Render Free; Render Free Postgres — rejected because free Render databases expire 30 days after creation and have no backups.
- **Consequences:** Data survives free hosting, and the planned Leitner fields can be added with a normal migration. The backend must use asynchronous database access, a connection pool, SSL and migrations. Route tests use an injected fake repository; SQL and migration tests use a test branch from `TEST_DATABASE_URL` when it is configured. Neon compute scales to zero after inactivity, so the first query after idle can be slower. The static dictionary remains fast and independent of the database. No storage migration is expected later.

### 2026-12-10 — Hosting: one Render Free web service

- **Context:** The production setup is already one Node.js service: Express serves the built React frontend and the `/api` routes on one port. The app needs a public demo but no accounts, background jobs or separate frontend host. Render Free supports web services but not persistent disks.
- **Decision:** Deploy the existing single service to Render Free. Build with `npm install` and `npm run build`; start with `npm start`. Express keeps serving `apps/web/dist` and the API. Connect to Neon with `DATABASE_URL`; keep the existing `PORT` handling and relative `/api` URLs. Do not split the frontend to a static host or move the API to serverless functions.
- **Alternatives:** Render paid web service + persistent disk + SQLite — rejected because it costs about $7.25 per month and this project chooses the free plan; Render Free + SQLite — rejected because the filesystem is ephemeral and saved data would be lost on spin-down or redeploy; local-only SQLite — rejected because it gives no public demo; Vercel/Netlify frontend + serverless API — rejected because the Express app would need an adapter or a rewrite and would add a second deployment target.
- **Consequences:** One free public service and no CORS configuration. Render Free spins down after 15 minutes without traffic and takes about a minute to wake, so cold starts are expected. The service has 750 free instance hours per month and no shell, persistent disk or scaling beyond one instance. Neon is an external network dependency. Deployment must set `DATABASE_URL` as a secret; it must never be committed.

### 2026-12-10 — Configuration and secrets

- **Context:** Neon and Render are external services, and local development, tests and production need the same configuration names without committing secrets.
- **Decision:** Read configuration from environment variables only. `DATABASE_URL` is required and uses Neon's pooled connection string; `PORT` keeps the existing precedence (`PORT`, then `API_PORT`, then 3001); `TEST_DATABASE_URL` is optional, test-only and used by the SQL integration suite. Keep `.env.example` current with variable names and fake values; `.env` stays untracked and is never committed. Render stores `DATABASE_URL` as a secret, and the Neon region should be close to the Render region.
- **Alternatives:** Hard-code the connection string — rejected because it leaks credentials and breaks environments; commit `.env` — rejected; add a configuration library — deferred because the app needs only a few variables and Node can read the environment directly.
- **Consequences:** Local setup, tests and Render use the same variable names. A missing `DATABASE_URL` should fail clearly at startup rather than silently falling back to a local database. `.env.example` must be updated whenever a new required variable appears. The database URL must not appear in logs or error messages.

### 2026-12-10 — Single-player model: no users or roles

- **Context:** The requirements put user accounts, login, permissions and multi-user access out of scope. The glossary defines `Player` as the sole person using the app in one workspace, with no `users` or `roles` table, and the planned Smart Review Queue explicitly says roles stay out.
- **Decision:** Build a single-player app. Do not add a `users` table, `roles`, `user_id`, login, sessions or permission checks. Every `WordPattern` and `SolveAttempt` belongs to the one `Player`.
- **Alternatives:** Add a hidden default user or `user_id` now "for later" — rejected because it adds unused complexity and would force authentication work that the MVP does not need; build accounts and roles now — rejected because they are explicitly out of scope.
- **Consequences:** Schema, queries, UI and tests stay simple, and there is no auth flow to secure. If multi-user support ever becomes a real requirement, it will be a separate feature: add a `users` table, ownership columns, authentication and authorization. Because database access stays behind repository functions, that change should be contained rather than a rewrite.

### 2026-12-10 — Persistence boundary and SQL migrations

- **Context:** The API is currently one file. The MVP needs several routes, and the planned feature will add columns and a due query. If SQL is written directly in route handlers or tables are created ad hoc, the planned change would touch many files and tests.
- **Decision:** Keep database access in repository functions (patterns, attempts and stats). Route handlers validate input and call the repository. Use numbered SQL migrations applied on startup; migrations are the only way schema changes happen. Use plain SQL, not an ORM. Keep `export const app`, `serveFrontend` and the `import.meta.main` check so tests can import the app without starting a server. The app should accept an injected repository (or database handle) so tests can use a test database or a fake.
- **Alternatives:** SQL directly in `server.ts` — rejected because it couples routes to storage and makes the planned changes spread across the codebase; an ORM — rejected because two small tables and a few aggregates do not justify the dependency and abstraction; `CREATE TABLE IF NOT EXISTS` on every startup without versions — rejected because it cannot safely add or change columns later.
- **Consequences:** The Smart Review Queue becomes a migration plus repository/query changes, not a rewrite. Tests can run against a test database or a fake repository. The backend gains a few focused modules and a small migration runner, but no new framework. Every schema change must be recorded as a new migration, and migrations must be safe to run in order on an existing database.

### 2026-12-10 — Data model and invariants

- **Context:** The MVP stores a personal study deck and the results of drill questions. Stats group by word length and tag, and the planned review queue assumes one row per saved word with a single box state. Deleting a saved word must have a defined effect on its attempts.
- **Decision:** `word_patterns` has an integer ID, a `word` column normalized to uppercase A–Z and unique (2–15 letters), a nullable `clue_note`, a nullable `tag` (1–30 characters, normalized lowercase; no default), and a UTC `created_at`. Word length is derived from the word and is never accepted from the client; the API may still return it. `solve_attempts` has an integer ID, a unique client `attempt_id`, a `pattern_id` foreign key, a `solved` boolean, an integer `solve_time_ms`, a `mode` (`mask` or `anagram`), a `prompt` (1–60 characters), and a UTC `created_at`, with indexes on `pattern_id`, `created_at` and `attempt_id`. Deleting a `WordPattern` cascades to its `SolveAttempt` rows for the MVP.
- **Alternatives:** UUIDs instead of integers — rejected because the app has no offline sync or multi-device merge; allowing duplicate words — rejected because the deck would have ambiguous box state and stats; a separate tags table or many-to-many tags — rejected because the glossary defines one `Tag` string per saved word and the MVP does not need tag management; soft delete or snapshotting the word/tag/length on each attempt — rejected for the MVP, but it is the path to choose if stats must survive deletion.
- **Consequences:** One word has one deck row, one tag and one box state, which keeps the future due queue simple. Deleting a word also deletes its attempt history, so stats and "most missed" reflect only existing words; this must be stated in the UI. Duplicate saves should be treated as a conflict rather than creating another row. Length cannot drift from the word, and UTC timestamps keep stats and scheduling consistent. Changing delete behavior later would require a data migration.

### 2026-12-10 — Practice Drill is client-side; attempts are the persisted record

- **Context:** The MVP runs a five-question flashcard drill and logs each answer. The planned feature adds a due queue and recalculates box levels when an attempt is saved. A persisted drill-session table would add state that the requirements do not need and would complicate switching between free practice and due practice.
- **Decision:** A `Drill Session` is a temporary batch of five random questions held in React state; there is no `drill_sessions` table. When the deck has fewer than five words, `POST /api/drill/top-up` first inserts missing Starter Pack words and the client reloads the deck. Selection and prompt generation are pure functions with an injected RNG, so tests repeat a fixed sequence and the MVP source can later be joined by a due-queue source. `POST /api/attempts` records one `SolveAttempt` per drill question with a client `attemptId`, `patternId`, `solved`, the client-measured `solveTimeMs`, `mode` and `prompt`; a repeated `attemptId` returns the existing attempt, and the server validates the duration and field ranges. `solved` is computed by the client and trusted. When the planned box logic arrives, the attempt insert and the `WordPattern` box/next-review update happen in one transaction. No server-side timer or session start/end is needed for the MVP.
- **Alternatives:** Persist drill sessions and questions in the database — rejected because the glossary defines a Drill Session as temporary React state and the MVP has no resume or multi-device requirement; time the question on the server — rejected because it requires persisted start/end state and adds no value for a single user; record only the final drill score — rejected because the MVP needs per-question timing and the planned queue needs per-attempt results.
- **Consequences:** The drill stays simple and can switch between free practice and the future due queue without a schema change. The client measures solve time, so the value is not tamper-proof; that is acceptable for a single-player study app, and the server still validates the range. The future box update belongs in the attempt-recording path, ideally the same repository or service function, so every attempt updates scheduling consistently.

### 2026-12-10 — Solver search and dictionary contract

- **Context:** The Solver View searches a built-in English word list by a letter mask or a letter pool. The results, validation and tests depend on unambiguous matching rules, and the word list must be free to use and fast to query.
- **Decision:** Bundle the ENABLE word list (2–15 letters), load it once at Express startup into memory and inject a small fixed list in tests; never store it in Postgres. Normalize dictionary words and input to uppercase A–Z and ignore spaces. A mask is a fixed-length pattern of letters and `_` wildcards; it matches words of exactly that length with letters in the fixed positions. A letter pool matches any word that can be formed from a subset of the supplied letters, using each letter no more than its available count; it does not require using every letter. If both a mask and a letter pool are supplied, both constraints apply; at least one is required. Search runs on an explicit **Search** action, not while typing. Results are capped at 200 and ordered by length ascending, then alphabetically. `GET /api/search` returns `{ words }`.
- **Alternatives:** Store the dictionary in Postgres — rejected because it is read-only, static and faster in memory; use a paid dictionary API — rejected as out of scope; exact-anagram matching only — rejected because word-game players expect shorter words from a pool; search entirely in the browser — rejected because the requirements define an API and the list is loaded by Express.
- **Consequences:** Search is fast, deterministic and works offline. The matching rules are now a testable contract; changing them later changes user-visible results. The word list's license and attribution must be included, and the list must be available in development and in the production build/start path. The 200-result cap keeps responses small; ranking or pagination can be tuned later without a schema change.

### 2026-12-10 — API and error conventions

- **Context:** The requirements define search, deck, attempt and stats endpoints. The frontend and backend are separate workspaces, and the planned feature will add another endpoint. Without a shared convention, field names, status codes and error shapes would drift.
- **Decision:** Keep every route under `/api`, return JSON and use relative URLs from the frontend (no CORS). Use camelCase in JSON (`clueNote`, `tag`, `patternId`, `attemptId`, `solveTimeMs`, `createdAt`) and snake_case only in the database. Errors use `{ error: { code, message } }` with a documented enum: `invalid_request`, `invalid_query`, `invalid_word`, `invalid_clue_note`, `invalid_tag`, `invalid_attempt`, `pattern_not_found`, `not_found`, `duplicate_word`, `payload_too_large`, `internal_error`. Use 400 for invalid input, 404 for a missing pattern or route, 409 for a duplicate normalized word, 413 for a body over 10 KB, and 500 for unexpected failures. The MVP contracts are: `GET /api/search` returns `{ words }`; `GET /api/patterns` returns `{ patterns: WordPattern[] }`; `POST /api/patterns` returns `201 { pattern: WordPattern }`; `DELETE /api/patterns/:id` returns 204; `POST /api/attempts` returns 201 with `{ attempt: SolveAttempt }`, and a repeated `attemptId` returns 200 with the existing attempt; `GET /api/stats` returns `{ byLength, byTag, mostMissed }`. Ordering: deck newest first; search length ascending then A–Z; `byLength` ascending; `byTag` A–Z; most-missed count, then latest attempt, then `patternId`. Round accuracy to three decimals and average milliseconds to the nearest integer. Validate at the route boundary and keep request/response types explicit in the API and mirrored in `apps/web/src/api.ts`.
- **Alternatives:** snake_case JSON — rejected because the React/TypeScript code uses camelCase; plain string errors — rejected because the frontend needs a stable code to distinguish cases; GraphQL or tRPC — rejected as unnecessary for seven small endpoints; a shared types package — deferred because duplicating a few small types is simpler for the MVP and a shared package can be added if drift becomes a problem.
- **Consequences:** Frontend and tests can rely on stable shapes and status codes. Adding a field is backward-compatible; renaming one is not. The API and web types must be kept in sync manually until a shared package exists. Planned endpoints such as the due queue should follow the same conventions.

### 2026-12-10 — Starter Pack seeding: once, idempotent, permanent deletion

- **Context:** The app must work immediately with a Starter Pack of 15–20 saved words, but the user must be able to delete saved words. If seeding runs whenever the table is empty, deleted starter words would reappear. The project also needs a repeatable database command.
- **Decision:** Store the 15–20 Starter Pack entries in `data/seed.json`. Provide `npm run db:seed`. It runs in a transaction, checks an `app_meta` marker (for example `starter_pack_seeded`), inserts the Starter Pack words from the file if the marker is absent (the file's sample `attempts` are ignored), then sets the marker. The unique normalized word constraint makes the insert conflict-safe, so running the command twice is a no-op and never creates duplicates. Schema migrations create tables only; they do not insert starter data. On a fresh database, startup applies the migrations and then runs the same seed routine once, so the app works immediately; `npm run db:seed` exposes that routine for manual or bootstrap use. Drill top-up reads the same file, skips words already in the deck and inserts the chosen entries in one transaction before showing questions. Once the marker is set, deleting all `WordPattern` rows does not clear it, so an empty deck remains a valid permanent state and neither startup nor the next `db:seed` reseeds. Restoring the Starter Pack later would be a separate, explicit action.
- **Alternatives:** Seed on every startup or whenever the table is empty — rejected because it resurrects words the user deleted; seed inside the initial migration — workable, but it mixes schema changes with content and makes a repeatable `db:seed` command awkward; plain insert with conflict handling but no marker — rejected because deleted starter words would be reinserted on every run.
- **Consequences:** The Starter Pack appears once per database, and users can permanently delete it. The marker lives with the data and must be included in backups. Changing the Starter Pack content later requires a new versioned seed or migration, not just rerunning the old seed. `npm run db:seed` needs `DATABASE_URL` and should be safe to run in development, tests and production; it must report whether it seeded or skipped.

### 2026-12-10 — Stats definitions

- **Context:** The Stats View must show accuracy and average solve time by word length and tag, plus the most-missed words. Without fixed definitions, the API, SQL, chart and tests would disagree about what the numbers mean.
- **Decision:** Stats are all-time for the MVP; no date-range filter is required. Accuracy is solved attempts divided by total attempts for each group. Average solve time is calculated over solved attempts only and returned in milliseconds; the UI formats it. Groups are word length (derived from the word) and the single optional Tag. The most-missed list contains saved words with the highest count of unsolved attempts, limited to the top 10 and tie-broken by the most recent attempt, then by `patternId` ascending. `GET /api/stats` returns `{ byLength, byTag, mostMissed }`; each group includes its key, attempt count, solved count, accuracy rounded to three decimals and average solve time in milliseconds rounded to the nearest integer. Groups with no attempts are omitted, and the UI shows an empty state when there is no data.
- **Alternatives:** Average over all attempts including failures — rejected because abandoned or failed attempts would distort solve speed; a last-30-days window — rejected for the MVP because the requirement asks for aggregate progress and a window can be added later without a schema change; materialized views or a separate stats table — rejected because the data is tiny and live aggregation is simpler; returning every word instead of a top-10 most-missed list — rejected because the view is meant to be a short focus list.
- **Consequences:** The stats queries are straightforward and can be computed live. "Average solve time" means time on correctly solved words only, which must be explained in the UI. All-time stats grow with use; with this app's data volume that is fine. A date filter or a different average definition can be added later without a migration, but it will change the API/UI contract and tests.
