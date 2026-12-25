# Product Requirements

> **Status:** draft.


---

## 1. Product overview

**Clue & Anagram Lab** is a lightweight web app for solving and practicing tricky word patterns. Crossword solvers and mobile word-game players (such as *Words of Wonders* fans) often get stuck on unfamiliar short words, recurring crosswordese, and scrambled letter wheels without a focused way to train their weak spots. The app combines a one-click pattern-and-anagram solver with a personal practice deck, a spaced-repetition **Due Queue** driven by Box Levels, and solve-speed stats.

## 2. Users

Everyone who loves crosswords.

## 3. User stories

* As a word-puzzle player, I want to search a built-in English word list by a Mask (like `_ A _ _ T`) or a Letter Pool (like `A E P L T`) and press **Search** so that I can find valid words when I get stuck.
* As a solver, I want to save a search result with an optional Clue Note and an optional Tag so that I can build a personal study deck.
* As a learner, I want to run a 5-question Practice Drill from my saved deck — topped up from the Starter Pack when needed — showing either a Mask or an anagram Drill Prompt so that I can test my recall.
* As a learner, I want the app to log whether I got each word right, which Drill Mode was shown, and how fast I answered so that I do not have to track my progress manually.
* As a solver, I want to view my accuracy and average solve time by word length and Tag, plus my Most-Missed Words, so that I can focus on the patterns that slow me down.
* As a returning player, I want my daily drill to prioritize words I missed or that are due for review so that I spend time on weak patterns instead of words I already know.
* As a player, I want to see how many words are due for review today so that I have a clear stopping point for each practice session.

## 4. Scope

### In scope (MVP)

* **Entities & Storage:** `WordPattern` (word, derived length, optional Clue Note, optional Tag, created timestamp, `boxLevel`, `nextReviewAt`) and `SolveAttempt` (client `attemptId`, pattern reference, solved boolean, solve time in milliseconds, Drill Mode, Drill Prompt, timestamp), persisted as described in `docs/architecture/data-model.md`. The bundled `DictionaryWord` list (300-word project list in `apps/api/assets/words.txt`, 2–15 letters) is loaded into Express memory at startup. `data/seed.json` is the Starter Pack source: it seeds a fresh database and tops up short drills.
* **Starter Pack:** `data/seed.json` holds 15–20 sample `WordPattern` entries. It is seeded once on a fresh database. A Practice Drill with fewer than five saved words tops up from this file and re-adds the chosen words.
* **Smart Review Queue:** every `WordPattern` carries a `boxLevel` (1–5) and a `nextReviewAt` UTC timestamp. New, seeded or re-added words start at Box 1 and are due immediately (`nextReviewAt` = `createdAt`). A stored new `SolveAttempt` updates the word's schedule in the same transaction: a solved answer advances one Box Level (Box 5 stays 5) and sets `nextReviewAt` to the attempt time plus 1, 3, 7, 14 or 30 days for previous Box 1, 2, 3, 4 or 5; an unsolved answer resets the word to Box 1 and makes it due immediately. A repeated `attemptId` leaves the schedule unchanged, and `solveTimeMs` does not affect it. A word is due when `nextReviewAt` is at or before the current server time. The header shows a **Due Today** badge with the total due count, and the Practice Drill defaults to a **Due Queue** drill when due words exist, with a **Due Queue / Free Practice** toggle.
* **Backend API (Node.js/Express):**
  * `GET /api/search?mask=...&letters=...` for Mask and Letter Pool matching.
  * `GET /api/patterns`, `POST /api/patterns`, and `DELETE /api/patterns/:id` to manage the saved deck.
  * `POST /api/drill/top-up` to add missing Starter Pack words when the deck has fewer than five.
  * `GET /api/drill/due` for the Due Queue: up to 10 due `WordPattern`s in due order plus `dueCount` (all saved due words).
  * `POST /api/attempts` to record one drill answer idempotently and update the word's Box Level and `nextReviewAt`.
  * `GET /api/stats` for aggregated accuracy, average solve time and Most-Missed Words.
* **Frontend UI (React):**
  * **Solver (View):** Mask and Letter Pool inputs, an explicit **Search** button, a result list with a **Save to Deck** form (optional Clue Note and Tag), and a **Saved** marker.
  * **Deck (View):** saved words with their Clue Notes, Tag and derived length, plus a delete action.
  * **Header Due Today badge:** shows the number of saved words currently due (`Due Today: <n>`); refreshed on load, on view change and after each confirmed attempt.
  * **Practice Drill:** a 5-question drill with a timer, Mask or anagram Drill Prompts, a text input, immediate feedback, retry on save failure, and a summary; defaults to the Due Queue when due words exist (due words first, remaining questions random from the saved deck) with a **Due Queue / Free Practice** toggle.
  * **Stats (View):** accuracy bars and average solve time by word length and by Tag, plus the Most-Missed Words list.
* **Quality contracts:** loading, error, empty and retry states; keyboard and screen-reader support; data survives reload and restart; documented API errors, ordering and rounding.

### Out of Scope

* **Related Words:** removed from the MVP. No related-word field, validation, or deck display.
* **Multiple Tags per WordPattern:** one optional Tag only; no Tag catalogue, rename, merge, or deletion.
* **Live search / type-ahead:** search runs only on the explicit Search action.
* **Server-side answer verification:** the client judges the answer; `solved` is trusted.
* **Long words and stress layouts:** words are 2–15 letters; Masks and Letter Pools must be non-empty and at most 15 letters/positions after spaces are ignored; Tags are 1–30; Drill Prompts are 1–60.
* **User accounts & login:** no registration, passwords, OAuth, or multi-user permissions (runs as a single-user local or demo workspace).
* **Payments & paid APIs:** no subscriptions, paywalls, or paid dictionary/AI definition services.
* **Native mobile apps & offline sync:** web browser only; no iOS/Android builds or complex PWA caching.
* **Mobile-specific layout:** no mobile breakpoints, touch gestures or native-style layout; the app targets desktop browsers, and the overflow rules keep long content inside the desktop layout.
* **Full crossword grid builder:** no interactive 15×15 grid editor, clue-publishing workflow, or multiplayer leaderboards.
* **Automated notifications:** no email reminders, push alerts, or background cron jobs.
* **Editing saved WordPatterns:** no editing of the word, Clue Note or Tag after saving; the MVP supports adding and deleting `WordPattern`s only.
* **Attempt history browsing:** no per-attempt history screen; the MVP shows only aggregated stats.
* **Stats date filters or export:** no date-range picker, CSV export, or reporting beyond the all-time aggregates.

## 5. Acceptance criteria

The checks below are the test contract for the MVP. Every request and response is JSON. All errors use `{ error: { code, message } }`. Timestamps are UTC ISO 8601. The API conventions and the exact copy in this section are part of the contract.

### 5.1 API, UI and quality conventions

* **Errors:** `400 invalid_request` (malformed JSON; a body that is not a JSON object, including an absent or unparsed body due to a missing/non-JSON `Content-Type`; or a `:id` that does not match `/^[1-9]\d*$/`); `400 invalid_query` (search); `400 invalid_word`, `invalid_clue_note`, `invalid_tag` (pattern fields); `400 invalid_attempt` (attempt fields); `404 pattern_not_found`; `404 not_found` (unknown route); `409 duplicate_word`; `413 payload_too_large` (request body over 10 KB); `500 internal_error`. A known body field is always reported by its own code: a missing field, a wrong value type or an invalid value for `word`, `clueNote`, `tag`, `attemptId`, `patternId`, `solved`, `solveTimeMs`, `mode` or `prompt` returns that field's code and never `invalid_request`. The message is human-readable and is not asserted by tests.
* **Envelopes:** every success response is a JSON object with named fields: search `{ words: string[], truncated: boolean }` (uppercase `DictionaryWord`s; `truncated` is `true` when more than 200 words matched); deck `{ patterns: WordPattern[] }`; create pattern `201 { pattern: WordPattern }`; top-up `201 { added: WordPattern[] }`; drill due `{ patterns: WordPattern[], dueCount: number }`; attempt `201 { attempt }`; duplicate `attemptId` `200 { attempt }`; stats `{ byLength, byTag, mostMissed, untaggedWords }`; version `{ name, version }`. `DELETE` returns `204` with no body.
* **Ordering:** deck newest first (`createdAt` descending, then `id` descending); search by length ascending, then A–Z; `byLength` ascending; `byTag` A–Z; `mostMissed` by `unsolvedCount` descending, then `lastAttemptAt` descending, then `patternId` ascending; drill due by `boxLevel` ascending, then `nextReviewAt` ascending, then `id` ascending (at most 10 patterns; `dueCount` counts all saved due words).
* **Rounding:** `accuracy` rounded to three decimals; `averageSolveTimeMs` rounded to the nearest integer; `lastAttemptAt` is the latest attempt of any result.
* **Bodies and fields:** request bodies are JSON of at most 10 KB; a larger body returns `413 payload_too_large` and creates nothing. Unknown fields are ignored, unknown query parameters are ignored, and a client-supplied `length`, `boxLevel` or `nextReviewAt` is ignored.
* **Validation order:** `POST /api/patterns` checks `word`, then `clueNote`, then `tag`; the first failing check decides the error code. `POST /api/attempts` validates every field first (malformed JSON or a non-object body → `400 invalid_request`; the first failing field → `400 invalid_attempt`), then looks up an existing `attemptId` (`200`), and only for a new `attemptId` checks that `patternId` exists (`404 pattern_not_found`).
* **Navigation:** a header links Solver, Deck, Practice and Stats; Solver is the default; the active view has `aria-current="page"`; the view is stored in the URL hash (`#solver`, `#deck`, `#practice`, `#stats`), so reload, Back and Forward reopen the same view and an unknown hash opens Solver.
* **Loading:** every fetch shows a loading state, disables its submit control, and ignores a late response from an older request.
* **Accessibility:** every input has a label; Enter submits; feedback and errors use `role="status"` and `role="alert"`; correct/incorrect is not conveyed by colour alone; charts have an accessible table alternative. After a save focus returns to the saved result; after a delete it moves to the next row, or to the empty state when the deck becomes empty; when a new question appears it moves to the answer input.
* **Rendering:** words, Clue Notes and Tags are rendered as text; HTML in a Clue Note is displayed as characters, never executed.
* **Persistence:** patterns (including `boxLevel` and `nextReviewAt`) and attempts survive page reload and API restart.
* **Verification layers:** Supertest and React Testing Library tests use an in-memory fake repository and a fixed injected dictionary. The claims that need real Postgres — patterns and attempts surviving an API restart, the cascade from `DELETE /api/patterns/:id` to its `SolveAttempt`s, two simultaneous attempts with one `attemptId` creating exactly one row, an attempt and its schedule update in one transaction, two new attempts for the same word applying both schedule updates, a repeated `attemptId` leaving the schedule unchanged, a top-up in one transaction, the Starter Pack marker, and the due-queue filter, order and count — are verified by the required `npm run test:db` job against `TEST_DATABASE_URL`; a missing `TEST_DATABASE_URL` fails that job instead of skipping it. Playwright runs against a separate database branch reset by `npm run db:reset` before the run and never against the development database.
* **Seeding:** a fresh database is one without the `app_meta` marker `starter_pack_seeded`, not one with empty tables. When the API starts on a fresh database, the 15–20 Starter Pack words from `data/seed.json` are inserted once and the marker is set; when the marker is present, startup inserts nothing. `npm run db:seed` runs the same routine and is safe to run twice: it prints exactly `Starter Pack seeded: N patterns.` after inserting `N` words, or `Starter Pack already seeded: skipped.` when the marker is present, and exits 0 in both cases. Deleting every `WordPattern` does not clear the marker. Seeded words start at `boxLevel: 1` with `nextReviewAt` equal to their `createdAt`; the file's sample `attempts` do not change the schedule.
* **Copy:** the exact strings in this section are shown; tests assert them.

### 5.2 Story 1 — Search by Mask or Letter Pool

* Given the Player opens the Solver (View), then both fields are empty, no results are shown, and the prompt says `Enter a mask, a letter pool, or both.`
* Given the Player enters the Mask `_ A _ _ T` and activates **Search**, when the response arrives, then every result is an uppercase `DictionaryWord` of exactly five letters with `A` second and `T` fifth; spaces and case are ignored; results are ordered by length ascending, then A–Z.
* Given the Player enters the Letter Pool `A E P L T`, when the search runs, then every result can be formed from a subset of those letters, using each letter no more often than it appears; not every pool letter must be used; letter case and spaces are ignored for both fields.
* Given both a Mask and a Letter Pool, then a word must satisfy both; given only one field has non-whitespace input, only that constraint applies.
* Given both fields are empty or whitespace, when the Player activates Search, then `Enter a mask, a letter pool, or both.` is shown and no request is sent; the same request to the API returns `400 invalid_query`.
* The Solver (View) applies the character and length rules below before sending, checking characters first and then length (at most 15), so an invalid query is never sent from the UI; the API applies the same rules to callers that bypass it and returns `400 invalid_query`.
* Given a Mask contains a character that is not an ASCII letter or `_`, or a Letter Pool contains a character that is not an ASCII letter, after spaces are ignored and case is normalised, when the Player activates Search, then no request is sent and the Solver (View) shows `Search failed: invalid characters.` with no results; the same query sent directly to the API returns `400 invalid_query`.
* Given a Mask has more than 15 positions, counted after spaces are ignored, or a Letter Pool has more than 15 letters after spaces are ignored, when the Player activates Search, then no request is sent and the Solver (View) shows `Search failed: use at most 15 letters or positions.` with no results; the same query sent directly to the API returns `400 invalid_query`.
* Given a Mask or a Letter Pool with 1–15 letters/positions after spaces are ignored, including a single character (such as `_` or `a`), then it is valid search input: the request is sent, the API returns `200 { words: [], truncated: false }` when no `DictionaryWord` matches, and the Solver (View) shows `No words match these constraints.`; it is not `400 invalid_query`.
* Given no `DictionaryWord` matches, then the Solver (View) shows `No words match these constraints.` and no error.
* Given more than 200 words match, then the API returns `{ words, truncated: true }` with the first 200 in the documented order and the Solver (View) shows `Showing the first 200 words.`; given 200 or fewer match, `truncated` is `false` and that message is not shown.
* Given a search is in flight, then **Search** is disabled and `Searching…` is shown; a late response from an earlier request is ignored.
* Given the search API fails, including a `400 invalid_query` that the Solver's check should have prevented, then the Solver (View) shows `Search failed.` with **Retry** and no stale results; Retry sends the same query.
* Given a result is already saved, then it is marked `Saved` and its save form is disabled.
* Given the deck cannot be loaded when the Solver (View) opens, then search still works, no result is marked `Saved`, and saving an already-saved word returns `409 duplicate_word`.

### 5.3 Story 2 — Save and manage the deck

* Given a search result not marked `Saved`, when the Player chooses **Save to Deck**, then a form opens showing the word as read-only text, with optional Clue Note and Tag inputs; the word itself cannot be changed in the form.
* Given the form has a valid word and blank optional fields, when submitted, then `POST /api/patterns` returns `201 { pattern: WordPattern }` (`clueNote: null`, `tag: null`, derived `length`), the form closes, `Saved to your deck.` is shown, focus returns to the saved result, and the result is marked `Saved`.
* Given the Player saves a result, when the Deck (View) is opened next, then the new word is listed without a manual reload.
* Given `word` is missing, not a string, blank, shorter than 2, longer than 15, or contains anything except A–Z after trimming, then the API returns `400 invalid_word` and creates nothing; the Solver (View) has no word input, so this error cannot be triggered from the UI. To save a different word, the Player starts a new search.
* Given the word is already saved after trimming and uppercasing, then the API returns `409 duplicate_word`; the form shows `That word is already in your deck.`, no duplicate is created, and the result is marked `Saved`.
* Given a Clue Note longer than 280 characters after trimming, then `400 invalid_clue_note`; the form shows `Use at most 280 characters.` and keeps the values; a blank Clue Note is stored as `null`.
* Given a Tag that, after trimming and lowercasing, is not 1–30 characters matching `^[a-z0-9]+(?:-[a-z0-9]+)*$`, then `400 invalid_tag`; the form shows `Use 1–30 lowercase letters, digits or single hyphens.` and keeps the values; a blank Tag is stored as `null`.
* Given at least one saved `WordPattern`, when the Deck (View) opens, then it lists only saved words, newest first, with word, derived length, Clue Note and Tag; an unsaved `DictionaryWord` is not listed.
* Given no saved words, then the Deck (View) shows `Your deck is empty. A Practice Drill will add five words from the Starter Pack.`
* Given the Deck API fails, then the Deck (View) shows `Could not load the deck.` with **Retry**, not an empty deck.
* Given a saved word, when the Player chooses Delete, then a `role="dialog"` asks for confirmation with the accessible name `Delete <WORD>?` (`<WORD>` is the saved word, for example `Delete SLATE?`) and the text `This also deletes its drill attempts and their stats.`; **Delete** proceeds and **Cancel** closes it without a request.
* Given the Player confirms, then the API returns `204`, the row disappears, focus moves to the next row or to the empty state, its `SolveAttempt`s are deleted, and stats exclude both.
* Given `:id` does not match `/^[1-9]\d*$/`, then the API returns `400 invalid_request`; a syntactically valid integer above PostgreSQL's `int4` range is treated as not found rather than `500 internal_error`.
* Given the delete returns `404 pattern_not_found`, then the Deck (View) shows `That word is already gone.` and refreshes; given another error, the row stays and `Could not delete the word.` is shown.
* Given two saves of the same word overlap, then exactly one returns `201` and the other `409`; given two deletes overlap, then one returns `204` and the other `404`.
* Given a long word or Tag, then the Deck (View) wraps or truncates it with a `title`; it never overflows the layout.
* Given the Player reloads the page, then the Deck (View) still lists the same saved words.
* Given a saved word, then the MVP has no edit or Tag-management action; the only actions are save and delete.

### 5.4 Story 3 — Run a Practice Drill

The Practice Drill has two modes: **Due Queue** (the default when due words exist; see §5.7) and **Free Practice** (the full-deck drill described in this section). This section defines the shared question flow and the **Free Practice** preparation; the Due Queue preparation, the default mode and the **Due Queue / Free Practice** toggle are in §5.7.

* Given **Free Practice** is selected and the deck has at least five saved words, when the Player activates **Start Practice Drill**, then the client calls `GET /api/patterns` only (no top-up request) and the `Drill Session` has exactly five distinct questions chosen at random from the deck; each uses a Drill Mode chosen at random; the RNG is injected so tests repeat a fixed sequence.
* Given **Free Practice** is selected and the deck has 1–4 saved words, when the Player activates **Start Practice Drill**, then the client calls `GET /api/patterns`, sees that the deck is short, calls `POST /api/drill/top-up`, then reloads `GET /api/patterns` and builds the session from the reloaded deck; the API inserts missing Starter Pack words from `data/seed.json` in file order, skipping words already in the deck, in one transaction, until the deck has five words or the pack has no unused entries; it returns `201 { added }` listing only the inserted `WordPattern`s in file order; no word appears twice.
* Given **Free Practice** is selected and the top-up request fails, then `Could not add Starter Pack words.` is shown as `role="alert"` with **Retry**, no drill starts, and no question is shown; **Retry** repeats the whole preparation chain from `GET /api/patterns`.
* Given **Free Practice** is selected and an initial or post-top-up deck load fails, then `Could not load the deck.` is shown as `role="alert"` with **Retry**, no drill starts, and no question is shown; **Retry** repeats the whole preparation chain from `GET /api/patterns`. While preparation is in flight, a loading status is shown and start controls are disabled; late responses from older preparation attempts are ignored.
* Given two top-ups overlap, then no duplicate `WordPattern` is created and each response lists only the words it inserted.
* Given the deck already has five or more words, then `POST /api/drill/top-up` inserts nothing and returns `201 { added: [] }`.
* Given the top-up fails unexpectedly, then it returns `500 internal_error`, no rows are inserted, and the Practice Drill stays on the start screen.
* Given the deck is empty, then five Starter Pack words are inserted and used; no confirmation is shown.
* Given a Starter Pack word was previously deleted and is re-added, then it gets a new `id` and its deleted `SolveAttempt`s are not restored.
* Given fewer than five eligible words can be assembled after preparation, then the drill does not start and `Not enough words to start a drill.` is shown as `role="alert"` with **Start Practice Drill** available again.
* Given a question is shown, then the prompt is uppercase letters and `_`, separated by single spaces, at most 60 characters, and contains exactly `length` positions when spaces are ignored.
* Given Mask mode, then exactly `max(1, floor(length/2))` positions are `_`, the hidden positions are chosen with the injected RNG, at least one position is a fixed letter, and fixed letters match the word.
* Given anagram mode, then the prompt contains every letter of the word, including duplicates, in a shuffled order that differs from the word; if no different order exists (all letters are identical), Mask mode is used; shuffling is bounded and never retries indefinitely, even when the injected RNG always produces the identity order.
* Given the answer is typed in any case and with spaces or other whitespace, when submitted, then whitespace is ignored, the comparison is against the uppercase word, and `Correct.` is shown as `role="status"` immediately, before the attempt request completes.
* Given a wrong answer, then `Incorrect. The word is <WORD>.` is shown as `role="status"` immediately and the attempt is recorded with `solved: false`.
* Given the input is empty or whitespace, then `Enter an answer.` is shown as `role="alert"`, no attempt is sent, the timer continues, and the Player can submit again.
* Given the prompt first renders, then the timer starts once for that question (using a monotonic clock) and is not reset by re-renders, empty submissions or save retries; the first valid submission stops and freezes it; `solveTimeMs` is an integer clamped to 0–600000; time in a hidden tab still counts.
* Given a valid submission, then feedback is shown immediately, the answer input and submit control are disabled, the timer and a complete payload with a new `attemptId` are frozen on the first valid submit, and `POST /api/attempts` is sent with `attemptId`, `patternId`, `solved`, `solveTimeMs`, `mode` and `prompt`; **Next** is absent or disabled until the API confirms with `200` or `201`.
* Given the attempt request fails for any reason other than `404 pattern_not_found`, then `Could not save this attempt.` is shown as `role="alert"` with **Retry**; Retry resends the identical frozen payload including the same `attemptId`; **Next** stays disabled until Retry succeeds.
* Given the API returns `404 pattern_not_found`, then `This word was deleted.` is shown as `role="alert"`, no Retry, **Next** or summary is shown, the question is not recorded, and the Player can leave the drill.
* Given the attempt is saved, then **Next** is shown for questions 1–4; after the fifth answer is confirmed, the question is replaced immediately by the summary `You got N of 5 correct.` shown as `role="status"`, with **Practice again** and **Back to Deck**, and no **Next** or sixth question is shown; **Practice again** runs the whole preparation chain again for the same mode (see §5.7 for Due Queue).
* Given the Player activates **Leave drill** or **Back to Deck**, then saved attempts remain, unanswered questions are not recorded, words added by a top-up stay in the deck, and the Deck is shown (`#deck`).
* Given the Player reloads mid-drill, then the session is lost and already saved attempts remain.
* Given submit is double-clicked, then the button is disabled while in flight and the same `attemptId` prevents a duplicate.
* Loading and neutral messages use `role="status"`; validation and request failures use `role="alert"`; correct/incorrect feedback uses `role="status"`.

### 5.5 Story 4 — Log attempts accurately

* Given the client submits an answer, then `POST /api/attempts` receives `attemptId`, `patternId`, `solved`, `solveTimeMs`, `mode` and `prompt`; a new attempt returns `201 { attempt }` with `id` and UTC `createdAt`.
* Given a new attempt is stored, then the pattern's `boxLevel` and `nextReviewAt` are updated in the same transaction according to §5.7; the response remains `201 { attempt }` (the schedule fields are on `WordPattern` responses, not inside the attempt).
* Given a stored `SolveAttempt` and the same `attemptId` sent again with fields that pass validation, then the API returns `200 { attempt }` with the existing attempt, creates no second row, and leaves the pattern's `boxLevel` and `nextReviewAt` unchanged, even if the other valid fields differ; the supplied `patternId` is not looked up again, so a valid but different `patternId` does not produce a `404`.
* Given the same `attemptId` is sent again when the request fails validation (malformed JSON, a non-object body or an invalid field), then the API returns the validation error (`400 invalid_request` or `400 invalid_attempt`) and does not return the existing attempt.
* Given two requests with the same `attemptId` arrive at the same time, then exactly one row exists and both responses return that attempt (`201` and `200`, in either order).
* Given `attemptId` is missing, longer than 64 characters, or does not match `^[A-Za-z0-9-]+$`, then the API returns `400 invalid_attempt` and creates nothing.
* Given `solved` is missing or not a boolean, then `400 invalid_attempt`; the value is trusted from the client and stored as sent.
* Given `solveTimeMs` is an integer from 0 through 600000, it is accepted; a negative, non-integer, or greater value returns `400 invalid_attempt`.
* Given a new `attemptId` has a `patternId` that is a positive integer which does not exist, then `404 pattern_not_found`; a non-integer `patternId` returns `400 invalid_attempt`.
* Given a new `attemptId` has a positive integer `patternId` above PostgreSQL's `int4` range, then the API treats it as unknown and returns `404 pattern_not_found` rather than `500 internal_error`, and no attempt is created.
* Given `mode` is missing or not `mask` or `anagram`, or `prompt` is whitespace-only or longer than 60 characters, then `400 invalid_attempt`; `prompt` is stored verbatim.
* Given malformed JSON or a body that is not a JSON object, then `400 invalid_request`; a missing field, a wrong value type or an invalid value for any attempt field returns `400 invalid_attempt`; unknown fields are ignored.
* Given a valid attempt, then `mode` and `prompt` are stored as sent and `solved` matches the client; the server does not re-check the answer.
* Given an attempt is created, then it cannot be edited or deleted; `PATCH` or `DELETE` on an attempt route returns `404 not_found`.
* Given the pattern is deleted before the attempt arrives, then `404 pattern_not_found` and no attempt is created.
* Given the request body is over 10 KB, then the API returns `413 payload_too_large` and creates no attempt.
* Given an unexpected failure, then `500 internal_error` and no attempt is created.

### 5.6 Story 5 — View stats

* Given `GET /api/stats` is called, then it returns `byLength`, `byTag`, `mostMissed` and `untaggedWords`; groups with no attempts are omitted. `untaggedWords` is the number of saved `WordPattern`s with no Tag, whether or not they have attempts.
* `byLength` uses the derived word length (2–15), ordered ascending; each group has `length`, `attempts`, `solved`, `accuracy`, `averageSolveTimeMs`.
* `byTag` uses each word's single Tag, ordered A–Z; untagged words are excluded; an attempt counts once; a word with no Tag still counts in `byLength`.
* Accuracy is solved ÷ attempts, rounded to three decimals; average is the mean `solveTimeMs` over solved attempts, rounded to the nearest integer, or `null` when no solved attempts exist.
* `mostMissed` contains at most ten saved words with at least one unsolved attempt, ordered by `unsolvedCount` descending, then `lastAttemptAt` descending, then `patternId` ascending; `lastAttemptAt` is the latest attempt of any result.
* Given no attempts, the API returns empty arrays and the Stats (View) shows `No attempts yet. Run a Practice Drill to see stats.` with no bars and no averages.
* Given attempts exist but no word has an unsolved attempt, the Most-Missed list shows `No missed words yet.`
* Given `untaggedWords` is greater than 0 and at least one attempt exists, then the Stats (View) shows `Words without a Tag are not included in the Tag chart.`; given every saved word has no Tag, the Tag chart shows that note and no bars, without an error; given no attempts, the empty state is shown and the note is not.
* Given a group has no solved attempts, its average shows `—`; groups with no attempts are not charted at all.
* Given stats are shown, then the Stats (View) has one bar chart by length and one by Tag; each bar shows accuracy, the group's average time is shown as text beside the bar, and each chart has an accessible table with the same values.
* Accuracy is drawn as a whole percentage (for example `75%`); average solve time is shown as seconds with one decimal (for example `2.4 s`), or `—` when null; a Most-Missed row shows the word, its unsolved count and `lastAttemptAt` as UTC ISO 8601.
* Given the Stats API fails, then `Could not load stats.` with **Retry** is shown and stale numbers are hidden.
* Given the Stats (View) is opened, it shows all-time stats; there is no date filter and no export.
* Given the Stats (View) is opened or re-opened from the header, then it calls `GET /api/stats` again; results are not cached across view changes.
* Given a word is deleted, when the Stats (View) is opened again, then its attempts are excluded and it no longer appears in Most-Missed.

### 5.7 Story 6 — Smart Review Queue (due words and Box Levels)

#### Review schedule

* Every `WordPattern` returned by the API includes `boxLevel` (integer 1–5) and `nextReviewAt` (UTC ISO 8601 string) in the full `WordPattern` shape (`GET /api/patterns`, `POST /api/patterns`, top-up `added`, `GET /api/drill/due`); both are read-only, and a client-supplied `boxLevel` or `nextReviewAt` is ignored.
* Given a `WordPattern` is created by `POST /api/patterns`, re-added by `POST /api/drill/top-up`, or seeded from the Starter Pack, then `boxLevel` is `1` and `nextReviewAt` equals its `createdAt` (due immediately); the sample `attempts` in `data/seed.json` do not change either value.
* Given a new `attemptId` is stored with `solved: true`, then in the same transaction its pattern becomes `boxLevel` 2, 3, 4, 5 or 5 and `nextReviewAt` is set to the attempt `createdAt` plus 1, 3, 7, 14 or 30 days when the previous `boxLevel` was 1, 2, 3, 4 or 5 respectively; a day is exactly 24 hours (86 400 000 ms) added to the UTC timestamp.
* Given a new `attemptId` is stored with `solved: false`, then in the same transaction the pattern becomes `boxLevel: 1` and `nextReviewAt` equals the attempt `createdAt` (due immediately), whatever its previous box.
* Given `solveTimeMs` is slow or fast, the schedule does not change: only `solved` decides `boxLevel` and `nextReviewAt`; slow correct answers still advance. (Word speed remains visible only through Stats (View).)
* Given a repeated `attemptId` returns `200 { attempt }`, then the pattern's `boxLevel` and `nextReviewAt` are unchanged, even when the supplied `patternId` or other valid fields differ.
* Given an attempt request fails (`400 invalid_request` / `400 invalid_attempt`, `404 pattern_not_found`, `413 payload_too_large`, `500 internal_error`), then neither an attempt nor a schedule change is stored; the pattern keeps its `boxLevel` and `nextReviewAt`.
* Given two new attempts with different `attemptId`s for the same pattern are stored (including concurrently), then both schedule updates are applied in sequence inside their attempt transactions: no update is lost, and the final `boxLevel` and `nextReviewAt` match the two results applied in order.
* Given a word is deleted and re-added by top-up, then the new `WordPattern` starts at `boxLevel: 1` with `nextReviewAt = createdAt`; deleted `SolveAttempt`s are not restored.
* `GET /api/patterns` returns the new fields with every saved word whether or not it is due; deck ordering and Stats (View) groups and Most-Missed Words are unchanged (`boxLevel` and `nextReviewAt` are not Stats dimensions).

#### Due queue — `GET /api/drill/due`

* Given `GET /api/drill/due` is called, then it returns `200 { patterns: WordPattern[], dueCount: number }`; no request body or query parameters are required, unknown query parameters are ignored, other methods on `/api/drill/due` return `404 not_found`, and an unexpected failure returns `500 internal_error`.
* A saved `WordPattern` is due when its `nextReviewAt` is at or before the current server time (UTC); words with a future `nextReviewAt` are not due; overdue words stay due. `GET /api/drill/due` is read-only: it changes no fields, creates no rows and records no attempts.
* `patterns` contains up to 10 due `WordPattern`s in the full `WordPattern` shape, ordered by `boxLevel` ascending, then `nextReviewAt` ascending (oldest first), then `id` ascending; ties on `boxLevel` and `nextReviewAt` are broken by lower `id` first.
* `dueCount` is the total number of saved due `WordPattern`s and is not capped at 10: it equals `patterns.length` when at most 10 are due and is greater than `patterns.length` when more than 10 are due, with `patterns` holding the first 10 in the documented order.
* Given no saved words or no due words, then the response is `200 { patterns: [], dueCount: 0 }` and not an error.
* Given a due word is answered with a stored solved attempt, then its new `nextReviewAt` is in the future, so the next `GET /api/drill/due` no longer lists it and `dueCount` drops; given it is answered with a stored unsolved attempt, then it is Box 1 with `nextReviewAt` at or before now, stays due, and is ordered by its new `boxLevel`, `nextReviewAt` and `id`.
* Given a due word is deleted, then it is excluded from `patterns` and `dueCount`.

#### Header Due Today badge

* The header on every view shows the **Due Today** badge as text `Due Today: <n>`, where `<n>` is `dueCount` from `GET /api/drill/due` (for example `Due Today: 0`, `Due Today: 3`); the badge is rendered as text, not colour-only.
* Given the app loads or the view changes (hash change, including Back and Forward), then the header requests `GET /api/drill/due` and updates the badge; a late response from an older request is ignored.
* Given a Practice Drill attempt is confirmed (`200` or `201`), then the header requests `GET /api/drill/due` again and updates the count; late responses from older requests are ignored.
* Given the header due request fails, then the badge is hidden (no count is shown) and no blocking error message appears; the app keeps working, and the next view change or confirmed attempt retries the request automatically. While no response has arrived yet, no number is shown; `Due Today: 0` is shown only after a successful response with `dueCount: 0`.

#### Practice Drill modes — Due Queue and Free Practice

* Given the Practice Drill view opens, then it requests `GET /api/drill/due` (showing a loading status) and shows the start screen with a mode toggle offering **Due Queue** and **Free Practice**; the toggle is a labelled, keyboard-operable control and the selected mode is programmatically indicated; late responses from older requests are ignored.
* Given `dueCount` is greater than 0, then **Due Queue** is selected by default; given `dueCount` is 0, then **Free Practice** is selected and the **Due Queue** option is disabled and cannot be selected, with no error shown.
* Given the Player switches the toggle on the start screen, then only the selected mode changes; no preparation request starts until **Start Practice Drill** is activated.
* Given the due request that sets the default mode fails, then `Could not load the due queue.` is shown as `role="alert"` with **Retry**, no start controls or question are shown, and **Retry** calls `GET /api/drill/due` again; late responses are ignored.
* Given **Due Queue** is selected and the Player activates **Start Practice Drill**, then a loading status is shown, the start controls and the toggle are disabled, and preparation runs in this order: calls `GET /api/drill/due`; if `patterns` has at least five entries, the session uses its first five entries in that order (no `GET /api/patterns` and no `POST /api/drill/top-up`); if `patterns` has 1–4 entries, calls `GET /api/patterns`, calls `POST /api/drill/top-up` and reloads `GET /api/patterns` when the deck has fewer than five saved words, then fills the remaining slots to five with saved words not already chosen, selected at random with the injected RNG.
* Given due words exist, the **Due Queue** `Drill Session` has exactly five distinct questions: the chosen due words first in due order, followed by any filler saved words in random order; each question uses a Drill Mode chosen at random with the injected RNG; no word appears twice.
* Given fewer than five distinct eligible words can be assembled after the **Due Queue** preparation (the Starter Pack is exhausted), then the drill does not start and `Not enough words to start a drill.` is shown as `role="alert"` with **Start Practice Drill** available again; no question is shown.
* Given **Due Queue** preparation fails, then no drill starts and no question is shown: a due fetch failure shows `Could not load the due queue.` as `role="alert"` with **Retry**; a deck load failure shows `Could not load the deck.` as `role="alert"` with **Retry**; a top-up failure shows `Could not add Starter Pack words.` as `role="alert"` with **Retry**. **Retry** repeats the whole Due Queue preparation chain from `GET /api/drill/due`; while preparation is in flight a loading status is shown, start controls are disabled, and late responses from older preparation attempts are ignored.
* Given a top-up runs during **Due Queue** preparation, then it is requested only when the whole saved deck has fewer than five words, and added words stay in the deck.
* Given **Free Practice** is selected and the Player activates **Start Practice Drill**, then preparation and the session are exactly the §5.4 Free Practice flow (`GET /api/patterns`, top-up when the deck has fewer than five words, reload, five random distinct questions); no `GET /api/drill/due` is sent for preparation.
* Given a question in **Due Queue** mode is shown or answered, then every §5.4 rule applies identically (prompt format, timer, feedback copy, roles, frozen payload with a new `attemptId`, `Could not save this attempt.` retry, **Next** gating, `404 pattern_not_found` handling, **Leave drill**, reload behavior and double-submit protection); the attempt's `patternId` is the due word's `id`.
* Given the fifth answer is confirmed in **Due Queue** mode, then the summary shows `You got N of 5 correct.` as `role="status"` with **Practice again** and **Back to Deck**; **Practice again** prepares a new session in the mode that just finished: after a **Due Queue** session it starts with `GET /api/drill/due`, and if no words are due at that point (`dueCount: 0`) the view returns to the start screen with **Free Practice** selected and **Due Queue** disabled, with no error; after a **Free Practice** session it repeats the Free Practice chain. **Back to Deck** shows the Deck (`#deck`), saved attempts remain and unanswered questions are not recorded.
* Given a due word in an active session is deleted before its attempt is saved, then the attempt request returns `404 pattern_not_found` and the §5.4 `This word was deleted.` behavior applies; nothing is recorded and no schedule is updated.
* Given the Player switches to **Free Practice** while due words exist, then a **Free Practice** drill starts with the §5.4 chain and ignores the Due Queue; attempts from that drill still update each word's `boxLevel` and `nextReviewAt` (§ review schedule) and the header badge refreshes after each confirmed attempt.

## 6. Data

All timestamps are UTC ISO 8601 strings. JSON uses camelCase; database column names use snake_case, as recorded in `docs/architecture/data-model.md`. `data/seed.json` is the Starter Pack source: it seeds a fresh database and tops up short drills. The running app never writes to it.

### DictionaryWord

A read-only word from the bundled 300-word project word list (`apps/api/assets/words.txt`), normalized to uppercase A–Z and 2–15 letters. It is not persisted, has no `id`, Clue Note or Tag, and cannot be edited. Search results are `DictionaryWord`s. Tests inject a small fixed dictionary so results do not depend on the full list.

### WordPattern

A word saved to the Player's personal study deck.

| Field | Type | Required | Rules |
| --- | --- | --- | --- |
| `id` | integer | read-only | Server-generated and unique. |
| `word` | string | yes | Trimmed and normalized to uppercase A–Z; 2–15 letters; no internal spaces; unique across the deck. A saved word does not have to be a `DictionaryWord`; the UI only saves search results. |
| `length` | integer | read-only | Derived from `word`; 2–15. A client-supplied value is ignored. |
| `clueNote` | string or null | no | Trimmed; at most 280 characters; blank or whitespace is stored as `null`. |
| `tag` | string or null | no | Trimming and lowercasing produce 1–30 characters matching `^[a-z0-9]+(?:-[a-z0-9]+)*$`; blank is stored as `null`. |
| `createdAt` | string | read-only | UTC timestamp set by the server. |
| `boxLevel` | integer | read-only | Box Level 1–5. Set to `1` when the pattern is created (save, top-up, seed); changed only by a new `SolveAttempt` (see Review schedule and Due Queue). A client-supplied value is ignored. |
| `nextReviewAt` | string | read-only | UTC timestamp when the pattern becomes due. Set to `createdAt` when the pattern is created (due immediately); changed only by a new `SolveAttempt` together with `boxLevel`. A client-supplied value is ignored. |

A duplicate normalized `word` is a conflict (`409`). Deleting a `WordPattern` also deletes all of its `SolveAttempt`s. Every `WordPattern` response (`GET /api/patterns`, `POST /api/patterns`, top-up `added`, `GET /api/drill/due`) includes `boxLevel` and `nextReviewAt`.

### Tag

`Tag` is a single optional value attached to a `WordPattern`, not a separate saved entity. There is no Tag catalogue, Tag rename, or Tag merge. A `WordPattern` may have no Tag. `byTag` groups by this value; untagged words are excluded from that chart but still count by length.

### Related Word

`Related Word` is out of scope for the MVP. There is no field, validation, or display for it.

### SolveAttempt

One recorded answer from a Practice Drill question.

| Field | Type | Required | Rules |
| --- | --- | --- | --- |
| `id` | integer | read-only | Server-generated and unique. |
| `attemptId` | string | yes | Client-generated idempotency key, 1–64 characters matching `^[A-Za-z0-9-]+$`, unique across attempts. A repeat with valid fields returns the existing attempt with `200`. |
| `patternId` | integer | yes | A positive integer referring to an existing `WordPattern`; an unknown id is `404`. |
| `solved` | boolean | yes | `true` for a correct answer, `false` for a wrong answer. The client computes it; the server trusts it. |
| `solveTimeMs` | integer | yes | 0–600000 milliseconds, measured by the client from prompt render to submission and clamped by the client; the server validates the range. |
| `mode` | string | yes | Drill Mode, either `mask` or `anagram`. |
| `prompt` | string | yes | The Drill Prompt exactly as shown, 1–60 characters, stored verbatim. |
| `createdAt` | string | read-only | UTC timestamp set by the server. |

`SolveAttempt`s are immutable in the MVP: there is no edit or delete endpoint. They are deleted when their `WordPattern` is deleted.

### Drill Session and DrillQuestion (temporary)

A `Drill Session` is not persisted; there is no drill-session table. It contains exactly five distinct questions with an injected RNG for tests. Each `DrillQuestion` uses one Drill Mode chosen at random; if an anagram cannot differ from the word, Mask mode is used. Each temporary `DrillQuestion` carries `patternId`, `word`, `mode` and `prompt`; the Player's progress and timer live in Practice Drill state. In **Free Practice** mode the five questions are chosen at random from the saved deck; in **Due Queue** mode the first up to five due words in due-queue order are chosen first and the remaining slots are filled at random from other saved words. When the whole deck has fewer than five words, `POST /api/drill/top-up` adds Starter Pack words first. Words are 2–15 letters.

### Starter Pack

`data/seed.json` holds the 15–20 curated Starter Pack `WordPattern` entries (`word`, optional `clueNote`, optional `tag`). Its optional `attempts` arrays are sample data for tests and are ignored by the seed and the top-up. The file is seeded once on a fresh database using the `app_meta` marker (a fresh database is one without the marker, not one with empty tables), and it is the source for every drill top-up. `npm run db:seed` runs the same routine as startup, is safe to run twice, and prints the result defined in §5.1. The app never writes to it. Seeded words start at `boxLevel: 1` with `nextReviewAt` equal to their `createdAt`; the sample `attempts` do not change the schedule.

`POST /api/drill/top-up` tops up a short deck: in one transaction it inserts, in file order, Starter Pack words whose normalized word is not already in the deck, until the deck has five words or no unused entries remain, and returns `201 { added: WordPattern[] }` with only the inserted rows. A re-added word gets a new `id`, `boxLevel: 1` and `nextReviewAt` equal to its `createdAt`; its deleted `SolveAttempt`s are not restored. Startup does not otherwise re-add deleted words, and no confirmation is shown before a top-up.

### Seed file

`data/seed.json` has the shape `{ "deck": { "name", "description", "words": [...] } }`. `deck.name` and `deck.description` are file metadata that the app ignores. Each entry in `words` has `word`, optional `clueNote`, optional `tag`, and an optional `attempts` array of sample `SolveAttempt`s. Server-generated `id`, derived `length`, `boxLevel` and `nextReviewAt` are omitted; attempts are nested under their word, so they omit `patternId` too. The sample `createdAt` timestamps exist only so tests can order data deterministically; the API ignores client-supplied timestamps. Each attempt carries a unique `attemptId`. The file contains no long-word or long-Tag stress cases, no Related Words, and at most one `tag` per word; every value must satisfy the rules above.

### Review schedule and Due Queue

Every new `WordPattern` starts at `boxLevel: 1` with `nextReviewAt` equal to its `createdAt` (due immediately). When a new `SolveAttempt` is stored (`201`), the same transaction updates its pattern:

| Result | Previous `boxLevel` | New `boxLevel` | New `nextReviewAt` |
| --- | --- | --- | --- |
| `solved: true` | 1 | 2 | attempt `createdAt` + 1 day |
| `solved: true` | 2 | 3 | attempt `createdAt` + 3 days |
| `solved: true` | 3 | 4 | attempt `createdAt` + 7 days |
| `solved: true` | 4 | 5 | attempt `createdAt` + 14 days |
| `solved: true` | 5 | 5 | attempt `createdAt` + 30 days |
| `solved: false` | 1–5 | 1 | attempt `createdAt` (due immediately) |

A day is an exact 24-hour UTC duration. `solveTimeMs` does not affect the schedule. A repeated `attemptId` (`200`) and any failed attempt request leave `boxLevel` and `nextReviewAt` unchanged. Deleting a `WordPattern` removes it from the due queue.

A saved `WordPattern` is due when `nextReviewAt <= now` (the server's current UTC time). `GET /api/drill/due` returns `{ patterns, dueCount }`: `patterns` lists at most 10 saved due `WordPattern`s ordered by `boxLevel` ascending, then `nextReviewAt` ascending, then `id` ascending; `dueCount` counts all saved due `WordPattern`s. The endpoint is read-only and accepts no parameters. `boxLevel` and `nextReviewAt` are not used in Stats groups or Most-Missed Words.

### Derived statistics

`GET /api/stats` returns:

* `byLength`: `{ length, attempts, solved, accuracy, averageSolveTimeMs }[]`
* `byTag`: `{ tag, attempts, solved, accuracy, averageSolveTimeMs }[]`
* `mostMissed`: `{ patternId, word, unsolvedCount, lastAttemptAt }[]`
* `untaggedWords`: `number` — the count of saved `WordPattern`s whose `tag` is `null`, whether or not they have attempts.

`accuracy` is a number from 0 to 1, rounded to three decimals. `averageSolveTimeMs` is a non-negative integer or `null` when the group has no solved attempts; it is the mean over solved attempts, rounded to the nearest integer. Groups with no attempts are omitted. `byTag` does not include untagged words. `untaggedWords` counts saved words, so it does not depend on attempts. `mostMissed` contains at most ten saved `WordPattern`s with at least one unsolved attempt, ordered by `unsolvedCount` descending, then `lastAttemptAt` descending, then `patternId` ascending; `lastAttemptAt` is the latest attempt of any result. Stats are all-time; there is no date filter.

## 7. Open questions

* Are the current 15 Starter Pack entries in `data/seed.json` final, or should they be replaced?
