# Architecture

These docs record **how** the application is built and **why**. Keep them short and up to date: AI agents read `README.md` and `decisions.md` before every task (they are loaded automatically through `opencode.jsonc`), and read the other files when relevant.

- `README.md` — overview: parts of the system, how they talk, cross-cutting rules.
- `data-model.md` — tables, relations and keys.
- `backend.md` — backend structure, API endpoints and rules.
- `frontend.md` — frontend structure and rules.
- `decisions.md` — the decision log.

## Current implementation

The MVP is implemented in slices. The API supports version, search, pattern list/create/delete, drill top-up, due queue, idempotent attempt with schedule updates, and stats endpoints; the frontend has hash navigation and the Solver, Deck, Practice Drill, and Stats views. See `backend.md`, `frontend.md`, and `docs/requirements.md` for the endpoints, conventions, and acceptance criteria.

Story 6 (Smart Review Queue) is implemented end to end: migration `002_review_schedule.sql`, `boxLevel` and `nextReviewAt` on every `WordPattern`, atomic schedule updates for new attempts, and `GET /api/drill/due` on the backend; the header Due Today badge and the Practice Drill Due Queue / Free Practice modes on the frontend. Unit, Supertest, real-Postgres and Playwright coverage are in place (see `backend.md` and `frontend.md`).

| Part | Location | Technology |
| --- | --- | --- |
| Frontend | `apps/web` | React 19, TypeScript, Vite, Tailwind CSS 4 |
| Backend | `apps/api` | Node.js, Express 5, TypeScript |
| Unit tests | `apps/*/src/**/*.test.ts(x)` | Vitest, React Testing Library, Supertest |
| End-to-end tests | `e2e/` | Playwright |
| Workspace | root `package.json` | npm workspaces |

## Libraries

- Backend (`apps/api`): Express 5, TypeScript and `pg` for Neon Postgres. No ORM (plain SQL with numbered migrations), no validation library, no config library; local scripts use Node's `--env-file-if-exists`.
- Frontend (`apps/web`): React 19 and React DOM with Tailwind CSS 4. No router, state-management, form, validation or UI component library; navigation uses the URL hash. Native `<dialog>` provides the Deck delete confirmation.
- Shared types: none; `apps/web/src/api.ts` mirrors the API types manually.
- Folder layouts and rules: `backend.md`, `frontend.md`, `data-model.md`.

## How the applications communicate

```
Browser ──► Vite dev server (localhost:5173) ──/api/*──► Express (localhost:3001)
```

- The frontend uses relative URLs such as `fetch('/api/version')`.
- In development, the Vite proxy (`apps/web/vite.config.ts`) forwards every `/api/*` request to Express. The browser sees a single origin, so no CORS setup is needed.
- Ports can be changed with the `API_PORT` and `WEB_PORT` environment variables.
- In production there is no Vite: Express serves the frontend and the API from the same origin, so relative `/api` URLs keep working and still no CORS is needed. The whole application deploys as one Node.js web service (build: `npm run build`, start: `npm start`) on Render Free, with Neon Postgres for storage. See `decisions.md`.

## Cross-cutting rules

### Errors and response envelopes

- Every API route lives under `/api`, returns JSON, and errors use `{ error: { code, message } }` with a human-readable message.
- Error codes and statuses: `400 invalid_request` (malformed JSON, a non-object or unparsed body, or a `:id` that does not match `/^[1-9]\d*$/`), `400 invalid_query` (search), `400 invalid_word` / `invalid_clue_note` / `invalid_tag` (pattern fields), `400 invalid_attempt` (attempt fields), `404 pattern_not_found`, `404 not_found` (unknown route), `409 duplicate_word`, `413 payload_too_large` (body over 10 KB), `500 internal_error`.
- Every success response wraps its data under a named field: search `{ words, truncated }`; deck `{ patterns }`; create pattern `201 { pattern }`; top-up `201 { added }`; drill due `{ patterns, dueCount }`; attempt `201 { attempt }`, repeated `attemptId` `200 { attempt }`; stats `{ byLength, byTag, mostMissed, untaggedWords }`; version `{ name, version }`. `DELETE` returns `204` with no body.
- Unsupported methods under `/api` return `404 not_found`; `OPTIONS` and `HEAD` are rejected before the routers so Express's automatic method responses cannot bypass the JSON error handler (`HEAD` has status `404` with no response body).
- JSON uses camelCase; database tables and columns use snake_case.
- Ordering, rounding, per-endpoint shapes and validation order are listed in `backend.md`.

### Validation

- Validate input at the route boundary.
- For a known body field, a missing field, wrong value type or invalid value returns that field's own code and never `invalid_request`: `invalid_word`, `invalid_clue_note`, `invalid_tag` or `invalid_attempt`.
- `invalid_request` covers malformed JSON, a body that is not an ordinary object (including an absent or empty body when an object body is required, even with `Content-Type: application/json`), and a `:id` that does not match `/^[1-9]\d*$/`. An empty object is still validated field-by-field.
- `POST /api/patterns` checks `word`, then `clueNote`, then `tag`; the first failing check decides the code. `POST /api/attempts` validates every field first, then looks up an existing `attemptId` (`200`), and only for a new `attemptId` checks that `patternId` exists (`404 pattern_not_found`).
- Request bodies are JSON of at most 10 KB; a larger body returns `413 payload_too_large` and creates nothing. Unknown body fields and unknown query parameters are ignored; client-supplied `length`, `boxLevel` and `nextReviewAt` are ignored.
- Field limits and rules: words are 2–15 letters; search input (Mask or Letter Pool) is 1–15 letters/positions after spaces are ignored (a 1-character query is valid and matches no word; both fields empty is `400 invalid_query`); Clue Notes at most 280 characters; Tags 1–30 lowercase letters, digits or single hyphens; Drill Prompts 1–60 characters. Full rules are in `docs/requirements.md` and `backend.md`.

### Configuration and environment

- Configuration comes from environment variables only, never hard-coded and never committed. Keep `.env.example` up to date with variable names and fake values; `.env` stays untracked. Secrets must not appear in logs or error messages. Local dev, seed, reset, `test:db` and `test:e2e` scripts load the root `.env` through Node's built-in `--env-file-if-exists` flag; Render supplies environment variables directly.
- `DATABASE_URL` (required) — Neon's pooled PostgreSQL connection string.
- `PORT` — server port, with precedence `PORT`, then `API_PORT`, then `3001`.
- `TEST_DATABASE_URL` (test-only, required for `npm run test:db`, `npm run db:reset` and `npm run test:e2e`) — separate test branch; a missing value fails the job instead of skipping. `npm run test:e2e` runs `npm run db:reset` first, passes `TEST_DATABASE_URL` to the API as `DATABASE_URL` and never reuses a dev server, so Playwright never touches the development database.
- Hosting: one Render Free web service; secrets such as `DATABASE_URL` are set in Render, and the Neon region should be close to the Render region.

### Rules for reuse

- Backend: validators, repositories and the error middleware are the shared seams; routes stay thin and search helpers are pure. Tests inject the fake repository and a fixed `dictionaryWords` list instead of touching real services.
- Frontend: API calls go through `api.ts` (`request<T>` + `ApiError`); shared UI lives in `components/`, pure helpers in `lib/`, and each view keeps its async state locally. Do not add a shared types package or a store without a new decision.
- Dependencies: new runtime dependencies require a recorded decision in `decisions.md`; prefer an existing helper over a new library.
