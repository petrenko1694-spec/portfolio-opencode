# Data model

All timestamps are UTC ISO 8601 strings. JSON uses camelCase; database tables and columns use snake_case. Schema changes happen only through numbered SQL migrations (see `backend.md`); migrations create tables only and never insert starter data.

## Tables

### `word_patterns` (WordPattern)

| Column | Type | Rules |
| --- | --- | --- |
| `id` | integer | Primary key, server-generated, unique. |
| `word` | text | Required; trimmed and normalized to uppercase A–Z; 2–15 letters; no internal spaces; unique across the deck. |
| `clue_note` | text, nullable | Trimmed; at most 280 characters; missing, explicit `null`, blank or whitespace is stored as `null`. |
| `tag` | text, nullable | Trimmed and lowercased; 1–30 characters matching `^[a-z0-9]+(?:-[a-z0-9]+)*$`; missing, explicit `null`, blank or whitespace is stored as `null`; no default. One Tag per WordPattern. |
| `created_at` | timestamptz | UTC timestamp set by the server (`not null default now()`); serialized as ISO 8601 UTC. |

- `length` is not stored as a column: it is derived from `word` (2–15) when queried and returned by the API. A client-supplied `length` is ignored.
- A duplicate normalized `word` is a conflict (`409 duplicate_word`).
- A saved word does not have to be a `DictionaryWord`; the UI only saves search results.

### `solve_attempts` (SolveAttempt)

| Column | Type | Rules |
| --- | --- | --- |
| `id` | integer | Primary key, server-generated, unique. |
| `attempt_id` | text | Required client idempotency key; 1–64 characters matching `^[A-Za-z0-9-]+$`; unique across attempts. |
| `pattern_id` | integer | Required foreign key to `word_patterns(id)`; positive integer; an unknown id is `404 pattern_not_found`. |
| `solved` | boolean | Required; client-computed and trusted; stored as sent. `true` for correct, `false` for incorrect. |
| `solve_time_ms` | integer | Required; 0–600000 milliseconds; measured by the client from prompt render to submission; validated by the server. |
| `mode` | text | Required; Drill Mode: `mask` or `anagram`; stored as sent. |
| `prompt` | text | Required; the Drill Prompt exactly as shown; 1–60 characters; whitespace-only is invalid; stored verbatim. |
| `created_at` | timestamptz | UTC timestamp set by the server (`not null default now()`); serialized as ISO 8601 UTC. |

Indexes: `pattern_id`; `attempt_id` is unique.

`SolveAttempt`s are immutable in the MVP: no edit or delete endpoint (`PATCH`/`DELETE` on `/api/attempts` or an attempt route returns `404 not_found`). They are deleted when their `WordPattern` is deleted.

### `app_meta`

A single-column markers table: `key text PRIMARY KEY`. The MVP marker is `starter_pack_seeded`: its presence means the Starter Pack has been seeded once. A fresh database is one without this marker, not one with empty tables. Deleting every `WordPattern` does not clear the marker.

### `schema_migrations`

Infrastructure table for the hand-written migration runner: one row per applied numbered `.sql` migration (`version`, `applied_at`). It is not exposed through the API.

## Relations and invariants

- One `WordPattern` has zero or many `SolveAttempt`s; each `SolveAttempt` belongs to exactly one `WordPattern` (`pattern_id` foreign key).
- Deleting a `WordPattern` cascades to its `SolveAttempt` rows; both disappear from stats and Most-Missed Words.
- `word` uniqueness (on the normalized uppercase word) and `attempt_id` uniqueness enforce one deck row per word and idempotent attempt recording, including under overlapping requests. The in-memory fake repository mirrors pattern word uniqueness, newest-first ordering, the pattern-to-attempt cascade, `attempt_id` uniqueness, and the same attempt lookup order as Postgres (existing `attemptId` → `200`, then `patternId` existence → `404`, with positive `patternId > 2147483647` treated as missing). Pattern, attempt and top-up inserts use `INSERT ... ON CONFLICT ... DO NOTHING RETURNING *` (patterns: 0 rows → `409 duplicate_word`; attempts: 0 rows → select the existing attempt → `200`; top-up: return only the returned rows). Attempt creation also takes a transaction-scoped advisory lock keyed by `attemptId` before lookup, range checks and insert, so an out-of-`int4` request serializes with a concurrent duplicate. Deletes use `DELETE ... WHERE id = $1 RETURNING id` (0 rows → `404 pattern_not_found`) and rely on the cascade; a valid decimal ID above PostgreSQL's `int4` range also maps to `404 pattern_not_found` (`22003` → no row). A foreign-key violation (`23503`) or out-of-`int4` positive `patternId` (`22003`, with excessively large numeric values guarded before SQL) on attempt insert maps to `404 pattern_not_found`.
- Single-player model: no `users` table, no `roles`, no `user_id`, no login or sessions. Every `WordPattern` and `SolveAttempt` belongs to the one Player.
- A valid repeat of a stored `attemptId` returns the existing attempt with `200`, without looking up `patternId` again; invalid repeats return their validation error. Two simultaneous requests with one `attemptId` create exactly one row and both return it (`201` and `200`, in either order).
- `DictionaryWord` is not persisted: the bundled 300-word project list (`apps/api/assets/words.txt`, 2–15 letters) is loaded once into Express memory at startup as `dictionaryWords` and injected as a small fixed list in tests.
- A Drill Session is not persisted: there is no `drill_sessions` table; it is temporary React state.
- The Starter Pack source is `data/seed.json` with shape `{ "deck": { "name", "description", "words": [...] } }`. `deck.name`/`description`, each word's sample `attempts` and sample `createdAt`, and client-supplied `id`/`length` are ignored or generated by the server. A word re-added by drill top-up gets a new `id`; its deleted `SolveAttempt`s are not restored.

## Derived values

- `length` = number of letters in `word` (2–15), computed when queried (no stored column).
- Stats are computed live from existing rows; nothing is stored as a stats table or materialized view. Groups with no attempts are omitted.
- `byLength`: group by derived length, ascending; `{ length, attempts, solved, accuracy, averageSolveTimeMs }`.
- `byTag`: group by the single Tag A–Z, excluding untagged words; `{ tag, attempts, solved, accuracy, averageSolveTimeMs }`.
- `accuracy` = solved ÷ attempts rounded half-up to three decimals (0–1); both Postgres and the fake compute it through the shared pure `toStatsGroup()` helper in `repositories/stats.ts` from raw counts.
- `averageSolveTimeMs` = mean of `solveTimeMs` over solved attempts only, rounded half-up to the nearest millisecond (integer) or `null` when the group has no solved attempts; it is computed by the same `toStatsGroup()` helper, with SQL returning the raw `SUM(solve_time_ms) FILTER (WHERE solved)`.
- `byTag` is ordered by code point (ASCII/code-unit order): Postgres uses `COLLATE "C"` and the fake compares strings with plain `<`/`>`, never `localeCompare`, so Tag order does not depend on database or host locale. `byLength` is ordered by numeric length ascending.
- `mostMissed` is limited to 10 saved words with at least one unsolved attempt, ordered by `unsolvedCount` descending, then `lastAttemptAt` descending, then `patternId` ascending; each row is `{ patternId, word, unsolvedCount, lastAttemptAt }`. `lastAttemptAt` is the latest attempt of any result for that word (solved or unsolved), serialized as UTC ISO 8601. The fake repository mirrors this ranking and limit.
- `untaggedWords`: number of saved `WordPattern`s with `tag` null, whether or not they have attempts; it is a deck count, so it does not depend on attempts.
- Stats are all-time; there is no date filter. Postgres computes them live with four read-only queries (no stats table or transaction); groups with no attempts are omitted, and the fake mirrors the same joins, grouping, ordering, rounding and untagged count.
