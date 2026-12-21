# Story 4 — how attempt logging works from browser click to PostgreSQL

Story 4 is about recording a drill answer as a `SolveAttempt` without duplicates or lost retries. The browser already knows the answered word and judges correctness locally; the server validates the payload, stores it idempotently and returns the canonical saved row. The Stats endpoint and Stats view belong to Story 5 and are not part of this flow.

## End-to-end path

```text
Player clicks Submit answer (or presses Enter)
  -> PracticeDrillPage.submitAnswer()
  -> normalizeAnswer() + calculateSolveTimeMs() + createAttemptInput()
  -> immediate Correct. / Incorrect. feedback in the browser
  -> api.saveAttempt(payload) -> request<T>() -> fetch('/api/attempts')
  -> Express: createApp() JSON parser (10 KB limit)
  -> createAttemptsRouter() handler
  -> validateNewAttempt() -> 400 invalid_request / invalid_attempt on failure
  -> repository.createAttempt()
  -> PostgreSQL: transaction + advisory lock for the attemptId
  -> SELECT existing attempt OR INSERT into solve_attempts
  -> COMMIT
  -> 201 { attempt } (new) / 200 { attempt } (repeat) / 404 pattern_not_found
  -> PracticeDrillPage.sendAttempt() marks the question confirmed
  -> Next for questions 1–4, or Drill Summary after question 5
```

## 1. Entering the Practice Drill

`apps/web/src/App.tsx` reads `location.hash` through `parseViewHash()` in `apps/web/src/lib/route.ts`. A hash of `#practice` renders `<PracticeDrillPage />`.

When the Player clicks **Start Practice Drill**, `PracticeDrillPage` runs `prepareDrill()`:

1. `fetchPatterns()` calls `GET /api/patterns` to load the saved deck.
2. If the deck has fewer than five words, `topUpDrill()` calls `POST /api/drill/top-up` and the page reloads `GET /api/patterns` so the new words have real `patternId`s.
3. `buildDrillSession(patterns, rng)` from `apps/web/src/lib/drill.ts` selects five distinct patterns and produces five `DrillQuestion` objects with `patternId`, `word`, `mode` (`"mask"` or `"anagram"`) and `prompt`.
4. The first question renders and `useLayoutEffect` in `PracticeDrillPage.tsx` starts its timer once, storing `{ question, startedAt: now() }` in `timerRef`. `now` defaults to `performance.now()`, so the timer is monotonic and hidden-tab time still counts.

Preparation state is local to the view and is intentionally temporary. It is separate from the Story 4 attempt-recording path below.

## 2. Clicking Submit answer in the browser

The answer input and **Submit answer** button live inside a `<form onSubmit={submitAnswer}>`, so clicking the button and pressing Enter take the same path.

In `apps/web/src/views/PracticeDrillPage.tsx`, `submitAnswer(event)` does the following:

1. It prevents the form's default page navigation and returns early if the page is not showing a question, if the current question already has a submission, or if `submissionLockRef` already locked this question.
2. It calls `normalizeAnswer(answer)` from `apps/web/src/lib/drill.ts`. That function removes all `\s` whitespace and uppercases the result. If nothing remains, it sets `answerError`; the page shows `Enter an answer.` with `role="alert"`, sends no request, keeps the timer running and allows another submit.
3. For a valid answer, it reads the start time from `timerRef` and calls `calculateSolveTimeMs(startedAt, now())`. This rounds the elapsed monotonic time and clamps it to `0`–`600000` milliseconds.
4. It asks the browser for a UUID with `crypto.randomUUID()`. This becomes the idempotency key `attemptId` for this answer.
5. It calls `createAttemptInput(currentQuestion, attemptId, answer, solveTimeMs)` from `lib/drill.ts`. The returned payload is:

   ```json
   {
     "attemptId": "c8e5...",
     "patternId": 12,
     "solved": true,
     "solveTimeMs": 1840,
     "mode": "mask",
     "prompt": "S _ A _ E"
   }
   ```

   `solved` is computed on the client by comparing the normalized answer with the uppercase word. The server trusts this boolean as stated by the contract. `mode` and `prompt` are copied from the displayed question; `prompt` is stored verbatim.

6. It stores that complete payload in component state and in `submissionLockRef`, and changes the question's submission phase to `saving`. From this point the first valid answer is frozen:
   - `Correct.` or `Incorrect. The word is <WORD>.` is rendered immediately as a `StatusMessage` with `role="status"`, before the network response arrives;
   - the answer input and **Submit answer** button become disabled;
   - the timer no longer changes the stored `solveTimeMs`;
   - empty submissions and save retries cannot create a new `attemptId` or payload.

7. It calls `void sendAttempt(currentQuestion, payload)`. The request runs asynchronously, without blocking the immediate feedback.

## 3. Sending the request from the frontend

`sendAttempt(question, payload)` in `PracticeDrillPage.tsx` calls `saveAttempt(payload)` from `apps/web/src/api.ts`, which uses the shared `request<T>()` helper:

- URL: `/api/attempts`
- method: `POST`
- headers: `Content-Type: application/json`
- body: `JSON.stringify(payload)`
- expected success envelope: `{ attempt: SolveAttempt }`

In development Vite proxies `/api/*` to Express on port 3001; in production Express serves both the built frontend and `/api` from the same origin, so the relative URL works in both cases.

`saveAttempt()` intentionally does not receive an `AbortSignal`. An attempt that has already been sent is allowed to finish even if the Player leaves the drill, because the server may already have stored it. The component tracks `aliveRef`; if the page has unmounted, a late response is ignored instead of updating UI that no longer exists.

`response.json()` is parsed by `request<T>()`. For a non-2xx response, `request()` reads the documented `{ error: { code, message } }` shape and throws `ApiError` with `status`, `code` and `message`. Both `200` and `201` are treated as successful saves for the client.

## 4. Handling the save result and retries

Back in `PracticeDrillPage.tsx`, `sendAttempt()` handles two outcomes:

- **Success (`200` or `201`):** For questions 1–4, the submission phase becomes `confirmed` and **Next** appears. Clicking **Next** calls `goToNextQuestion()`, which advances the index, clears the answer and submission lock, and lets the focus effect move focus to the next question's answer input. For question 5, the page immediately replaces the question with the Drill Summary `You got N of 5 correct.` (rendered with `role="status"`), with **Practice again** and **Back to Deck**; no sixth question or **Next** is rendered.
- **Failure other than `404 pattern_not_found`:** The phase becomes `error`, the page shows `Could not save this attempt.` as a `role="alert"` with a **Retry** button, and **Next** stays unavailable. `retryAttempt()` calls `sendAttempt(currentQuestion, state.submission.payload)` with the exact same frozen payload, including the same `attemptId`, `solveTimeMs`, `mode` and `prompt`. It does not restart the timer or generate a new UUID.
- **`404 pattern_not_found`:** The phase becomes `deleted` and the page shows `This word was deleted.` as a `role="alert"` without Retry or Next. The question is not counted or saved, and the Player can still follow **Leave drill**.

If the Player activates **Leave drill** or **Back to Deck**, the hash changes to `#deck` and the Practice view unmounts. Confirmed attempts stay in PostgreSQL, unanswered questions are not sent, and words added by a top-up remain in the deck. Reloading mid-drill loses the temporary Drill Session but keeps already saved attempts.

This retry design is why `attemptId` matters: if a request succeeded on the server but the response was lost, retrying the identical frozen payload returns the existing attempt with `200` instead of inserting a duplicate.

## 5. Express receives and validates the request

In production, `apps/api/src/server.ts` creates one repository by combining the Postgres pattern and attempt repositories:

```ts
const repository: Repository = {
  ...createPostgresPatternsRepository(getPool, readStarterPack()),
  ...createPostgresAttemptsRepository(getPool),
};
export const app = createApp({ repository, dictionaryWords: readDictionaryWords() });
```

`apps/api/src/app.ts` builds the Express application with `createApp()`:

1. `express.json({ limit: '10kb', verify })` parses JSON request bodies. A body over 10 KB produces a body-parser `entity.too.large` error, which `errorHandler()` maps to `413 payload_too_large`. Malformed JSON maps to `400 invalid_request`.
2. The `verify` hook records requests whose JSON body is empty in a `WeakSet`. A small middleware then rejects empty bodies on routes that require an object body (`POST /api/patterns` and `POST /api/attempts`) with `400 invalid_request`. An absent body or a non-JSON `Content-Type` also reaches validation as a non-object and returns `400 invalid_request`. A literal `{}` is still an object and goes to field validation.
3. `app.use('/api', createAttemptsRouter(repository))` mounts the attempt route.
4. Unknown `/api` routes return `404 not_found`, and Express's last `errorHandler` converts thrown errors into the documented JSON error envelope.

`apps/api/src/routes/attempts.ts` defines `createAttemptsRouter(repository)`. Its `POST /attempts` handler first calls `validateNewAttempt(request.body)` from `apps/api/src/validation.ts`:

- `isRecord()` rejects arrays, primitives, `null` and missing bodies as `400 invalid_request`.
- For an object, fields are checked in the fixed order `attemptId` → `patternId` → `solved` → `solveTimeMs` → `mode` → `prompt`. The first failing field returns `400 invalid_attempt` (`normalizeAttemptId`, `normalizeAttemptPatternId`, `normalizeSolved`, `normalizeSolveTimeMs`, `normalizeDrillMode`, `normalizePrompt`).
- `attemptId` is a 1–64 character string matching `^[A-Za-z0-9-]+$`.
- `patternId` is a positive integer JSON number.
- `solved` must be a boolean and is stored as sent.
- `solveTimeMs` is an integer from `0` through `600000`.
- `mode` is exactly `mask` or `anagram`.
- `prompt` is a non-whitespace-only string of at most 60 characters and is stored verbatim.
- Unknown body fields and client-supplied `id` or `createdAt` values are ignored; the server generates both.

If validation succeeds, the handler calls `await repository.createAttempt(input.value)`. It maps the repository result as follows:

| Repository result | Route response |
| --- | --- |
| `{ attempt, created: true }` | `201 { attempt }` |
| `{ attempt, created: false }` | `200 { attempt }` — the existing attempt for this `attemptId` |
| `null` | `404 pattern_not_found` |
| thrown `AppError` or unexpected error | `errorHandler()` → `400`, `413`, `500` or another documented code |

Validation always happens before the repository is called. That means a request with an existing `attemptId` but an invalid field still fails with `400 invalid_attempt` or `400 invalid_request`; it does not return the existing attempt.

## 6. PostgreSQL persistence and idempotency

`apps/api/src/repositories/attempts.ts` implements `createPostgresAttemptsRepository(getPool)`. Its `createAttempt(input)` uses one pooled client and one transaction:

```text
BEGIN
  SELECT pg_advisory_xact_lock(hashtextextended($1, 0))
    -- $1 = 'solve-attempt:' || input.attemptId
  findAttempt(attemptId):
    if row exists -> COMMIT, return { attempt, created: false }
  if patternId > 2147483647 -> COMMIT, return null
  INSERT INTO solve_attempts (...)
    ON CONFLICT (attempt_id) DO NOTHING
    RETURNING ...
  if inserted -> COMMIT, return { attempt, created: true }
  otherwise SELECT existing attempt:
    if found -> COMMIT, return { attempt, created: false }
    else throw unexpected error
COMMIT
```

Important details:

- **Per-`attemptId` serialization.** `pg_advisory_xact_lock` serializes the lookup, range check and insert for the same `attemptId` without adding a lock table. The lock is automatically released at transaction end. This also covers requests whose positive `patternId` is too large to reach PostgreSQL's normal insert-conflict path.
- **Existing-key short circuit.** A valid repeat is found by `findAttempt()` and returned as `200` without looking up the supplied `patternId` again. Other valid fields may differ; the stored attempt is returned unchanged.
- **Range and missing pattern.** For a new `attemptId`, a positive `patternId` above PostgreSQL `int4` (`2147483647`) cannot exist, so the repository commits and returns `null`. The route turns that into `404 pattern_not_found`. An unknown or just-deleted pattern is caught from PostgreSQL foreign-key error `23503` and also becomes `null`. Both create no row. The catch also maps PostgreSQL `22003` as a defensive path for numeric-range failures.
- **Conflict safety.** `ON CONFLICT (attempt_id) DO NOTHING RETURNING ...` prevents a second row even if another writer does not take the advisory lock. If the insert returns no row, `findAttempt()` loads the winner and returns `{ created: false }`.
- **Rollback and cleanup.** Any unexpected error rolls back the transaction if still open, rethrows to `errorHandler()`, and releases the client in `finally`. Unexpected failures become `500 internal_error` and create no attempt.
- **Column mapping.** `toSolveAttempt(row)` converts database columns from snake_case to camelCase and converts `created_at` to a UTC ISO 8601 string with `row.created_at.toISOString()`. The server supplies `id` and `createdAt`; the client cannot set them.

The schema in `apps/api/migrations/001_initial_schema.sql` backs this up:

```sql
CREATE TABLE solve_attempts (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  attempt_id text NOT NULL UNIQUE,
  pattern_id integer NOT NULL REFERENCES word_patterns (id) ON DELETE CASCADE,
  solved boolean NOT NULL,
  solve_time_ms integer NOT NULL,
  mode text NOT NULL,
  prompt text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX solve_attempts_pattern_id_idx ON solve_attempts (pattern_id);
```

The `attempt_id` unique constraint supports idempotency, the `pattern_id` foreign key guarantees that an attempt points to a saved `WordPattern`, and `ON DELETE CASCADE` removes a word's attempts when the word is deleted from the Deck. Attempts are immutable: there is no update or delete endpoint for them, so `PATCH` or `DELETE` on attempt routes falls through to the API's `404 not_found`.

## 7. Response travel back to the browser

The route sends `{ attempt }` as JSON. `request<T>()` returns it to `saveAttempt()`, then to `sendAttempt()`, which updates the local submission phase. The returned server row is not rendered as a list; the browser only needs to know that the save succeeded before enabling **Next** or showing the summary. The server is the source of truth for `id` and `createdAt`; the client keeps the frozen payload for any retry.

## 8. Tests and audit-hardening around this flow

- `apps/api/src/validation.test.ts` tests `validateNewAttempt()` field rules and error codes without relying on human-readable message text.
- `apps/api/src/routes/attempts.test.ts` uses Supertest with `createApp()` and the fake repository to cover `201`/`200` responses, validation order, empty and non-object bodies, `413` payloads, range handling, deleted patterns, trusted `solved`, ignored fields and unknown routes.
- `apps/api/src/test/fakeRepository.ts` mirrors the attempt contract in memory, including lookup order and the explicit `patternId > 2147483647` rule; `apps/api/src/test/fakeRepository.test.ts` checks those boundaries.
- `apps/api/src/repositories/attempts.db.test.ts` runs against real PostgreSQL under `npm run test:db`: server IDs and UTC timestamps, repeated `attemptId`, unknown/out-of-range `patternId`, concurrent same-key requests, deletion cascade, rollback on failure, and persistence after reopening the pool.
- `apps/web/src/views/PracticeDrillPage.test.tsx` mocks `fetch` and tests the timer and frozen payload, immediate feedback, empty-answer validation, same-payload retries, double-submit prevention, deleted-word handling, fifth-question summary and anagram payloads.
- `e2e/practice.spec.ts` drives the real browser through Vite and Express to the test database, submits five answers, verifies the `POST /api/attempts` envelope, replays a duplicate `attemptId` via HTTP `200`, checks the summary, restarts the drill and restores the deck.

## Files and functions involved

| File | Responsibility / functions |
| --- | --- |
| `apps/web/src/App.tsx` | Reads the active hash view (`parseViewHash` from `lib/route.ts`) and renders `PracticeDrillPage` for `#practice`. |
| `apps/web/src/views/PracticeDrillPage.tsx` | `prepareDrill()`, `submitAnswer()`, `sendAttempt()`, `retryAttempt()`, `goToNextQuestion()`, timer/submission refs and local drill state. |
| `apps/web/src/lib/drill.ts` | `buildDrillSession()`, `createMaskPrompt()`, `createAnagramPrompt()`, `normalizeAnswer()`, `calculateSolveTimeMs()`, `createAttemptInput()`. |
| `apps/web/src/api.ts` | `saveAttempt()`, shared `request<T>()`, `ApiError`, `AttemptInput`, `SolveAttempt`, `SaveAttemptResponse` and other endpoint types. |
| `apps/web/src/components/StatusMessage.tsx` | Renders `role="status"` / `role="alert"` feedback and optional **Retry**. |
| `apps/api/src/server.ts` | Builds the production `Repository` with the Postgres repositories and passes it and `dictionaryWords` to `createApp()`; `startServer()` starts Express. |
| `apps/api/src/app.ts` | `createApp()`: JSON parser with 10 KB limit, empty-body guard, route mounting, API 404 and final `errorHandler`. |
| `apps/api/src/routes/attempts.ts` | `createAttemptsRouter()` handler for `POST /api/attempts`; calls `validateNewAttempt()` and maps repository results to `201`, `200`, `404`. |
| `apps/api/src/validation.ts` | `validateNewAttempt()` and field normalizers for `attemptId`, `patternId`, `solved`, `solveTimeMs`, `mode`, `prompt`. |
| `apps/api/src/errors.ts` | `AppError` and `errorHandler()` mapping validation, body-parser and unexpected errors to `{ error: { code, message } }`. |
| `apps/api/src/repositories/types.ts` | `Repository`, `AttemptsRepository`, `NewSolveAttempt`, `SolveAttempt`, `CreateAttemptResult`. |
| `apps/api/src/repositories/attempts.ts` | `createPostgresAttemptsRepository()`, `findAttempt()`, `toSolveAttempt()`: transaction, advisory lock, range check, insert, conflict lookup and rollback. |
| `apps/api/migrations/001_initial_schema.sql` | `solve_attempts` table, unique `attempt_id`, foreign key to `word_patterns` with cascading delete, and `pattern_id` index. |
| `apps/api/src/test/fakeRepository.ts` | In-memory `createFakeRepository()` used by route tests; mirrors attempt uniqueness, lookup order and `int4` boundary. |
| `apps/api/src/repositories/attempts.db.test.ts` | Real-PostgreSQL tests for persistence, concurrency, idempotency, cascade and ranges. |
| `apps/web/src/views/PracticeDrillPage.test.tsx` | Frontend unit tests for answering, timers, retries, errors, summary and payloads. |
| `e2e/practice.spec.ts` | Full browser-to-database E2E flow, duplicate replay and deck restoration. |
