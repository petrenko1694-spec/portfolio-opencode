# Frontend

`apps/web` — React 19, TypeScript, Vite, Tailwind CSS 4. The rationale for each decision is in `decisions.md`; user stories, exact UI copy and acceptance criteria are in `docs/requirements.md`.

## Current implementation

- `src/main.tsx` renders `src/App.tsx`, which provides hash-based Solver/Deck/Practice/Stats navigation. Solver is the default; all four views are implemented.
- `src/views/SolverPage.tsx` implements explicit Mask/Letter Pool search, Saved markers, and the inline Save to Deck form. Search calls `GET /api/search`; saved markers load through `GET /api/patterns`; saving uses `POST /api/patterns`.
- `src/views/DeckPage.tsx` lists saved WordPatterns from `GET /api/patterns` and supports confirmed deletion through `DELETE /api/patterns/:id`.
- `src/views/PracticeDrillPage.tsx` prepares a five-question session, presents Mask/anagram prompts, records each answer through `POST /api/attempts`, and keeps session/timer state local to the view.
- `src/views/StatsPage.tsx` loads all-time stats from `GET /api/stats` on every open, shows accuracy and average solve-time charts by word length and Tag with accessible tables, the untagged note, and the Most-Missed Words list.
- `src/api.ts` provides the shared typed request helper, `ApiError`, and the version/search/pattern/drill/attempt/stats API functions; it skips JSON parsing for `204` responses.
- Styling uses Tailwind utility classes (`src/index.css` imports Tailwind).

## Libraries

- Runtime: React 19 and React DOM only. No router, state-management, form, validation or UI component library.
- Styling: Tailwind CSS 4 utility classes.
- Tests: Vitest + React Testing Library, querying by role, label or text and mocking `fetch` with `vi.stubGlobal`.
- API types are written manually in `src/api.ts`; no shared workspace package.

## Folder layout

```
apps/web/src/
  main.tsx
  App.tsx                 header, navigation, hash routing, layout
  api.ts                  request<T> helper, ApiError, endpoint functions and mirrored types
  views/
    SolverPage.tsx        search, saved markers, inline save form
    DeckPage.tsx          saved deck listing and delete confirmation
    PracticeDrillPage.tsx preparation, question/answer flow, attempt retries and summary
    StatsPage.tsx         fetch-on-open stats charts, untagged note and Most-Missed Words
  components/
    StatusMessage.tsx     status/alert and optional retry button
    StatsChart.tsx        aria-hidden accuracy bars plus accessible table
  lib/
    search.ts             client-side search validation
    drill.ts              session selection, prompt/answer helpers, timer calculation
    format.ts             whole-percent and seconds formatting for stats
    route.ts              hash parsing and navigation metadata
  test/setup.ts
```

Unit tests live next to the files they test (`*.test.ts(x)`). `e2e/solver.spec.ts` runs through the real browser, Vite proxy, Express API, and test database: it checks Mask search, the seeded `SLATE` marker, and saving `ABLE` across a page reload. `e2e/deck.spec.ts` verifies the Deck confirmation and delete flow. `e2e/practice.spec.ts` checks top-up/reload persistence, five real attempt saves, the `POST /api/attempts` envelope and HTTP duplicate replay (`200`), the summary, restart, and navigation; it snapshots and restores deck words around its destructive scenarios. `e2e/stats.spec.ts` creates known patterns and attempts through the API, verifies the length and Tag tables, untagged note, Most-Missed row with the raw API timestamp, refetch on reopening Stats, and the no-attempts empty state, restoring the deck afterwards. Playwright runs mutating scenarios with one worker against a reset test database.

## Structure and rules

- **Navigation and routing:** the active view lives in `location.hash`: `#solver`, `#deck`, `#practice`, `#stats`. Solver is the default view and an unknown hash opens Solver. Listen for `hashchange`; no router library. The header links Solver, Deck, Practice and Stats, and the active view has `aria-current="page"`.
- **API calls:** use relative `/api/...` URLs only (Vite proxies them in development; same origin in production). `src/api.ts` has one shared `request<T>` helper that parses the success envelope, turns `{ error: { code, message } }` into a typed `ApiError` with `status`, `code` and `message`, and supports `AbortSignal` for fetches that can be cancelled. It skips `response.json()` for `204`. Endpoint functions cover version, search, pattern listing/creation/deletion, drill top-up, attempt creation, and stats retrieval. Keep request and response types in `api.ts`, mirroring `backend.md` manually. Do not cache API results across view changes.
- **State and data fetching:** React state, props and small hooks only; no global store, context or cache library. Solver fetches saved patterns on mount so it can mark matching search results; a failed deck fetch is ignored and does not block search. Deck fetches the deck when opened and keeps loading, error, retry, and delete state locally. Stats fetches only `GET /api/stats` on every mount or reopen (no deck request, no cache) and aborts/ignores late responses, clearing stats on retry so stale numbers are not shown. Each view ignores stale responses with an abort signal or request ID.
- **Async states:** Solver and Deck fetches show loading feedback and disable relevant controls. Search clears stale results while loading or after an error; its Retry uses the normalized query snapshot from the failed request, not the current input values. Save retries keep the entered Clue Note and Tag. Deck distinguishes load errors from an empty deck, retries failed loads, and preserves a row when deletion fails. Practice preparation retries the whole GET/top-up/reload chain; attempt-save retries reuse the frozen payload. Stats shows `Loading stats…` while loading and `Could not load stats.` with **Retry** on error; when `byLength` is empty it shows only `No attempts yet. Run a Practice Drill to see stats.`, with no charts, Most-Missed list or untagged note. With attempts it shows both chart sections and Most-Missed: the untagged note appears only when `untaggedWords > 0` and `byTag` empty hides the Tag bars/table, and `No missed words yet.` appears inside the Most-Missed section when `mostMissed` is empty. Exact copy and required states are in `docs/requirements.md` §5.2–5.6. Stats adds no extra explanation of average solve time; averages are formatted through `lib/format.ts` as seconds with one decimal or `—` when `null`.
- **Forms:** controlled React forms with `useState` and explicit submit handlers; no form library. Search runs only on explicit **Search**, never live or type-ahead; `lib/search.ts` removes all `\s`, validates characters before the 15-character limit, uppercases the query, and rejects an empty query without sending a request. One-character input is valid. The inline save form shows the DictionaryWord as read-only text and only exposes optional Clue Note and Tag inputs. Blank values are sent as `null`.
- **UI and dialog:** Tailwind utility classes only; no UI component library. `components/StatusMessage.tsx` provides status/alert regions and an optional Retry button. `DeckPage` uses a native `<dialog>` for delete confirmation; Cancel sends no request.
- **Practice Drill:** preparation loads the deck, tops up only when fewer than five words are saved, then reloads it. Retry repeats the full preparation chain. The five-question Drill Session is selected with the injected RNG and stays in local component state; it is lost on reload or view change. Each prompt starts a monotonic timer once, and the first valid answer freezes the complete payload and UUID `attemptId`. Attempt retries resend that exact payload and do not abort the request on navigation. No session or attempt history is cached in the browser.
- **Accessibility:** implemented inputs have labels and forms submit with Enter. Neutral/loading/success feedback uses `role="status"`; validation and request failures use `role="alert"`. After a successful save, focus returns to that result. Deck rows and the empty state are focusable containers so focus can move after deletion. Practice focuses the answer input on each new question; correct/incorrect feedback is announced immediately, and **Next** is unavailable until an attempt save is confirmed. `StatsChart` marks its bar list `aria-hidden="true"` and pairs it with a visible accessible table (`caption`, column headers, row headers) containing the same values; accuracy is always shown as text, not colour alone, as a whole percentage with average solve time beside the bar. Stats renders `lastAttemptAt` verbatim inside `<time dateTime>` with no local-time conversion.
- **Rendering and layout:** Solver renders DictionaryWords as text and displays the saved word in the form as text, never HTML (`dangerouslySetInnerHTML` is not used). Deck renders words, Clue Notes and Tags as text; long content wraps and has a `title`. The app targets desktop browsers; no mobile-specific layout, touch gestures or offline/PWA sync.
- **Word list attribution:** none. The bundled word list is a small project-local list, so `App.tsx` renders no ENABLE or third-party footer line.

## Rules for reuse

- Pure helpers (drill selection and prompts with injected RNG, client-side search validation, formatting such as `formatPercent`/`formatSeconds`, hash parsing) live in `src/lib/` and are tested directly; views import them instead of duplicating rules.
- Shared UI such as status/retry feedback lives in `src/components/`; `StatsChart` provides the bar list and accessible table for both Stats charts, while the Deck delete dialog is local to `DeckPage`.
- API calls, error parsing and response types live only in `src/api.ts`; views do not call `fetch` directly.
- Do not create a shared workspace package or copy API types into a new file; mirror changes in `apps/web/src/api.ts` when the backend contract changes.
