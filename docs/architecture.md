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

- **Frontend structure** — pages, component folders, routing (whether you need a router at all).
- **State management** — React state and props first; add more only if needed.
- **Validation** — hand-written checks or a validation library.
- **Dictionary source** — which free, licensed English word list to bundle and how to attribute it.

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
| GET | `/api/search` | Search dictionary words by mask and/or letter pool | `200 { words: string[] }` | Planned |
| GET | `/api/patterns` | List the saved deck | `200 WordPattern[]` | Planned |
| POST | `/api/patterns` | Save a word to the deck | `201 WordPattern`; `409` for a duplicate word | Planned |
| DELETE | `/api/patterns/:id` | Delete a saved word | `204`; `404` if missing | Planned |
| POST | `/api/attempts` | Record one drill answer | `201 { attempt: SolveAttempt }`; `404` for an unknown pattern | Planned |
| GET | `/api/stats` | Aggregated accuracy and solve time | `200 { byLength, byTag, mostMissed }` | Planned |

## Decision log

### 2026-12-10 — Storage: Neon Postgres Free

- **Context:** The MVP must persist the saved deck (`WordPattern`), drill results (`SolveAttempt`) and stats across restarts and deploys. The app is single-user with two small relational tables, but the planned Smart Review Queue will later add `box_level` and `next_review_at` and needs dates that survive between sessions. Render Free has an ephemeral filesystem, so a SQLite or JSON file there would be lost on spin-down, restart or redeploy. The read-only dictionary is different: it is static and belongs in Express memory.
- **Decision:** Store `WordPattern` and `SolveAttempt` in Neon Postgres (Free plan). Connect with a pooled `DATABASE_URL` supplied as an environment variable. Keep `DictionaryWord` data in memory only, loaded from the static word list at startup. Do not add a `users` table or user-specific columns.
- **Alternatives:** In-memory first and Neon later — rejected because deck, attempts and stats would disappear and the planned due queue could not work across days; SQLite + Render persistent disk — rejected for this decision because the disk requires a paid Render service, although it is the simpler alternative if the project is allowed to pay; JSON file — rejected because it has no transactions or aggregation and has the same ephemeral problem on Render Free; Render Free Postgres — rejected because free Render databases expire 30 days after creation and have no backups.
- **Consequences:** Data survives free hosting, and the planned Leitner fields can be added with a normal migration. The backend must use asynchronous database access, a connection pool, SSL, migrations and a test strategy (a separate test database or branch, or a fake repository). Neon compute scales to zero after inactivity, so the first query after idle can be slower. The static dictionary remains fast and independent of the database. No storage migration is expected later.

### 2026-12-10 — Hosting: one Render Free web service

- **Context:** The production setup is already one Node.js service: Express serves the built React frontend and the `/api` routes on one port. The app needs a public demo but no accounts, background jobs or separate frontend host. Render Free supports web services but not persistent disks.
- **Decision:** Deploy the existing single service to Render Free. Build with `npm install` and `npm run build`; start with `npm start`. Express keeps serving `apps/web/dist` and the API. Connect to Neon with `DATABASE_URL`; keep the existing `PORT` handling and relative `/api` URLs. Do not split the frontend to a static host or move the API to serverless functions.
- **Alternatives:** Render paid web service + persistent disk + SQLite — rejected because it costs about $7.25 per month and this project chooses the free plan; Render Free + SQLite — rejected because the filesystem is ephemeral and saved data would be lost on spin-down or redeploy; local-only SQLite — rejected because it gives no public demo; Vercel/Netlify frontend + serverless API — rejected because the Express app would need an adapter or a rewrite and would add a second deployment target.
- **Consequences:** One free public service and no CORS configuration. Render Free spins down after 15 minutes without traffic and takes about a minute to wake, so cold starts are expected. The service has 750 free instance hours per month and no shell, persistent disk or scaling beyond one instance. Neon is an external network dependency. Deployment must set `DATABASE_URL` as a secret; it must never be committed.

### 2026-12-10 — Configuration and secrets

- **Context:** Neon and Render are external services, and local development, tests and production need the same configuration names without committing secrets.
- **Decision:** Read configuration from environment variables only. `DATABASE_URL` is required and uses Neon's pooled connection string; `PORT` keeps the existing precedence (`PORT`, then `API_PORT`, then 3001). Keep `.env.example` current with variable names and fake values; `.env` stays untracked and is never committed. Render stores `DATABASE_URL` as a secret, and the Neon region should be close to the Render region.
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
- **Decision:** `word_patterns` has an integer ID, a `word` column normalized to uppercase A–Z and unique, a nullable `clue_note`, a required `tag` string (default `general`), and a UTC `created_at`. Word length is derived from the word and is never accepted from the client; the API may still return it. `solve_attempts` has an integer ID, a `pattern_id` foreign key, a `solved` boolean, an integer `solve_time_ms`, and a UTC `created_at`, with indexes on `pattern_id` and `created_at`. Deleting a `WordPattern` cascades to its `SolveAttempt` rows for the MVP.
- **Alternatives:** UUIDs instead of integers — rejected because the app has no offline sync or multi-device merge; allowing duplicate words — rejected because the deck would have ambiguous box state and stats; a separate tags table or many-to-many tags — rejected because the glossary defines one `Tag` string per saved word and the MVP does not need tag management; soft delete or snapshotting the word/tag/length on each attempt — rejected for the MVP, but it is the path to choose if stats must survive deletion.
- **Consequences:** One word has one deck row, one tag and one box state, which keeps the future due queue simple. Deleting a word also deletes its attempt history, so stats and "most missed" reflect only existing words; this must be stated in the UI. Duplicate saves should be treated as a conflict rather than creating another row. Length cannot drift from the word, and UTC timestamps keep stats and scheduling consistent. Changing delete behavior later would require a data migration.

### 2026-12-10 — Practice Drill is client-side; attempts are the persisted record

- **Context:** The MVP runs a five-question flashcard drill and logs each answer. The planned feature adds a due queue and recalculates box levels when an attempt is saved. A persisted drill-session table would add state that the requirements do not need and would complicate switching between free practice and due practice.
- **Decision:** A `Drill Session` is a temporary batch of five questions held in React state; there is no `drill_sessions` table. Question selection goes through one source-agnostic function or hook, so the MVP source can later be joined by a due-queue source. `POST /api/attempts` records one `SolveAttempt` per drill question with `patternId`, `solved` and the client-measured `solveTimeMs`; the server validates that the duration is non-negative and bounded. When the planned box logic arrives, the attempt insert and the `WordPattern` box/next-review update happen in one transaction. No server-side timer or session start/end is needed for the MVP.
- **Alternatives:** Persist drill sessions and questions in the database — rejected because the glossary defines a Drill Session as temporary React state and the MVP has no resume or multi-device requirement; time the question on the server — rejected because it requires persisted start/end state and adds no value for a single user; record only the final drill score — rejected because the MVP needs per-question timing and the planned queue needs per-attempt results.
- **Consequences:** The drill stays simple and can switch between free practice and the future due queue without a schema change. The client measures solve time, so the value is not tamper-proof; that is acceptable for a single-player study app, and the server still validates the range. The future box update belongs in the attempt-recording path, ideally the same repository or service function, so every attempt updates scheduling consistently.

### 2026-12-10 — Solver search and dictionary contract

- **Context:** The Solver View searches a built-in English word list by a letter mask or a letter pool. The results, validation and tests depend on unambiguous matching rules, and the word list must be free to use and fast to query.
- **Decision:** Load a licensed static English word list once at Express startup into memory; never store it in Postgres. Normalize dictionary words and input to uppercase A–Z and ignore spaces. A mask is a fixed-length pattern of letters and `_` wildcards; it matches words of exactly that length with letters in the fixed positions. A letter pool matches any word that can be formed from a subset of the supplied letters, using each letter no more than its available count; it does not require using every letter. If both a mask and a letter pool are supplied, both constraints apply. At least one of the two is required. Results are capped at 200 and ordered by length, then alphabetically. `GET /api/search` returns the matching words.
- **Alternatives:** Store the dictionary in Postgres — rejected because it is read-only, static and faster in memory; use a paid dictionary API — rejected as out of scope; exact-anagram matching only — rejected because word-game players expect shorter words from a pool; search entirely in the browser — rejected because the requirements define an API and the list is loaded by Express.
- **Consequences:** Search is fast, deterministic and works offline. The matching rules are now a testable contract; changing them later changes user-visible results. The word list's license and attribution must be included, and the list must be available in development and in the production build/start path. The 200-result cap keeps responses small; ranking or pagination can be tuned later without a schema change.

### 2026-12-10 — API and error conventions

- **Context:** The requirements define search, deck, attempt and stats endpoints. The frontend and backend are separate workspaces, and the planned feature will add another endpoint. Without a shared convention, field names, status codes and error shapes would drift.
- **Decision:** Keep every route under `/api`, return JSON and use relative URLs from the frontend (no CORS). Use camelCase in JSON (`clueNote`, `patternId`, `solveTimeMs`, `createdAt`) and snake_case only in the database. Errors use `{ error: { code, message } }`. Use 400 for invalid input, 404 for a missing pattern, 409 for a duplicate normalized word, and 500 for unexpected failures. The MVP contracts are: `GET /api/search` returns `{ words }`; `GET /api/patterns` returns a `WordPattern[]`; `POST /api/patterns` returns 201 with the created `WordPattern`; `DELETE /api/patterns/:id` returns 204; `POST /api/attempts` returns 201 with `{ attempt: SolveAttempt }`; `GET /api/stats` returns grouped stats (defined in the stats entry). Validate at the route boundary and keep request/response types explicit in the API and mirrored in `apps/web/src/api.ts`.
- **Alternatives:** snake_case JSON — rejected because the React/TypeScript code uses camelCase; plain string errors — rejected because the frontend needs a stable code to distinguish cases; GraphQL or tRPC — rejected as unnecessary for six small endpoints; a shared types package — deferred because duplicating a few small types is simpler for the MVP and a shared package can be added if drift becomes a problem.
- **Consequences:** Frontend and tests can rely on stable shapes and status codes. Adding a field is backward-compatible; renaming one is not. The API and web types must be kept in sync manually until a shared package exists. Planned endpoints such as the due queue should follow the same conventions.

### 2026-12-10 — Starter Pack seeding: once, idempotent, permanent deletion

- **Context:** The app must work immediately with a Starter Pack of 15–20 saved words, but the user must be able to delete saved words. If seeding runs whenever the table is empty, deleted starter words would reappear. The project also needs a repeatable database command.
- **Decision:** Provide `npm run db:seed`. It runs in a transaction, checks an `app_meta` marker (for example `starter_pack_seeded`), inserts the 15–20 Starter Pack patterns if the marker is absent, then sets the marker. The unique normalized word constraint makes the insert conflict-safe, so running the command twice is a no-op and never creates duplicates. Schema migrations create tables only; they do not insert starter data. On a fresh database, startup applies the migrations and then runs the same seed routine once, so the app works immediately; `npm run db:seed` exposes that routine for manual or bootstrap use. Once the marker is set, deleting all `WordPattern` rows does not clear it, so an empty deck remains a valid permanent state and neither startup nor the next `db:seed` reseeds. Restoring the Starter Pack later would be a separate, explicit action.
- **Alternatives:** Seed on every startup or whenever the table is empty — rejected because it resurrects words the user deleted; seed inside the initial migration — workable, but it mixes schema changes with content and makes a repeatable `db:seed` command awkward; plain insert with conflict handling but no marker — rejected because deleted starter words would be reinserted on every run.
- **Consequences:** The Starter Pack appears once per database, and users can permanently delete it. The marker lives with the data and must be included in backups. Changing the Starter Pack content later requires a new versioned seed or migration, not just rerunning the old seed. `npm run db:seed` needs `DATABASE_URL` and should be safe to run in development, tests and production; it must report whether it seeded or skipped.

### 2026-12-10 — Stats definitions

- **Context:** The Stats View must show accuracy and average solve time by word length and tag, plus the most-missed words. Without fixed definitions, the API, SQL, chart and tests would disagree about what the numbers mean.
- **Decision:** Stats are all-time for the MVP; no date-range filter is required. Accuracy is solved attempts divided by total attempts for each group. Average solve time is calculated over solved attempts only and returned in milliseconds; the UI formats it. Groups are word length (derived from the word) and tag. The most-missed list contains saved words with the highest count of unsolved attempts, limited to the top 10 and tie-broken by the most recent attempt. `GET /api/stats` returns `{ byLength, byTag, mostMissed }`; each group includes its key, attempt count, solved count, accuracy and average solve time in milliseconds. Groups with no attempts are omitted, and the UI shows an empty state when there is no data.
- **Alternatives:** Average over all attempts including failures — rejected because abandoned or failed attempts would distort solve speed; a last-30-days window — rejected for the MVP because the requirement asks for aggregate progress and a window can be added later without a schema change; materialized views or a separate stats table — rejected because the data is tiny and live aggregation is simpler; returning every word instead of a top-10 most-missed list — rejected because the view is meant to be a short focus list.
- **Consequences:** The stats queries are straightforward and can be computed live. "Average solve time" means time on correctly solved words only, which must be explained in the UI. All-time stats grow with use; with this app's data volume that is fine. A date filter or a different average definition can be added later without a migration, but it will change the API/UI contract and tests.
