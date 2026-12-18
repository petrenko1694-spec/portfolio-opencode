# Frontend

`apps/web` — React 19, TypeScript, Vite, Tailwind CSS 4. The rationale for each decision is in `decisions.md`; user stories, exact UI copy and acceptance criteria are in `docs/requirements.md`.

## Starter infrastructure

- `src/main.tsx` renders `src/App.tsx`, currently the starter page.
- `src/api.ts` contains the functions that call the backend (currently `fetchVersion`).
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
  api.ts                  request<T> helper, ApiError, endpoint functions and types
  views/
    SolverPage.tsx        <SolverPage />
    DeckPage.tsx          <DeckPage />
    PracticeDrillPage.tsx <PracticeDrillPage />
    StatsPage.tsx         <StatsPage />
  components/             shared UI: confirm dialog, accuracy bars with accessible table, status/retry message
  lib/                    pure helpers: drill.ts, search.ts, format.ts, route.ts
  test/setup.ts
```

Tests live next to the files they test (`*.test.ts(x)`).

## Structure and rules

- **Navigation and routing:** the active view lives in `location.hash`: `#solver`, `#deck`, `#practice`, `#stats`. Solver is the default view and an unknown hash opens Solver. Listen for `hashchange`; no router library. The header links Solver, Deck, Practice and Stats, and the active view has `aria-current="page"`.
- **API calls:** use relative `/api/...` URLs only (Vite proxies them in development; same origin in production). `src/api.ts` has one shared `request<T>` helper that parses the success envelope, turns `{ error: { code, message } }` into a typed `ApiError` with `status`, `code` and `message`, and supports `AbortSignal`; endpoint functions for search, deck, top-up, attempts, stats and version call it. Keep all request and response types exported from `api.ts`, mirroring the envelopes and error codes in `backend.md` manually. Do not cache API results across view changes: opening or re-opening Stats calls `GET /api/stats` again.
- **State and data fetching:** React state, props and small hooks only; no global store, context or cache library. Each view fetches what it needs when opened or when an action requires it: Deck on open and after saves/deletes, Stats on every open, Solver fetches saved words on mount so results can be marked `Saved` (a failed deck load does not block search), Practice fetches or tops up the deck when starting a drill and keeps the `Drill Session` in local state. Each view keeps its loading, error and retry state locally (plain React state); late responses from older requests are ignored with a request counter or `AbortController`.
- **Async states:** every fetch shows a loading state, disables its submit control, and ignores a late response from an older request. Handle error (with **Retry** where required) and empty states, and never leave stale results or numbers visible after a failed request. Exact copy is in `docs/requirements.md`.
- **Forms:** controlled React forms with `useState` and explicit submit handlers; no form library. Keep entered values when the server returns a field error. Search runs only on explicit **Search**, never live or type-ahead; validate characters first, then length (`> 15`), before sending; empty input sends no request; a 1-character Mask or Letter Pool is valid and is sent (it shows the no-results message). The save form for a search result shows the word as read-only text; only optional Clue Note and Tag are inputs.
- **UI and dialog:** Tailwind utility classes only; no UI component library. Shared UI primitives live in `src/components/`; the delete confirmation uses the native `<dialog>` element with the accessible name required by `docs/requirements.md`, Delete and Cancel actions, and returns focus as specified.
- **Practice Drill state:** a Drill Session is temporary React state, not persisted (a reload mid-drill loses the session; already-saved attempts remain). Build 5 distinct questions from the deck, calling `POST /api/drill/top-up` and then reloading the deck when it has fewer than 5 words. Selection and prompt generation are pure functions in `src/lib/drill.ts` with an injected `rng: () => number` returning a value in `[0, 1)` (like `Math.random`); the exact call order is internal to `lib/drill.ts` and matched by its tests. Mask hides `max(1, floor(length/2))` positions using the RNG with at least one fixed letter; anagram prompts contain every letter and must differ from the word, otherwise Mask mode is used. The answer timer starts when the prompt renders, stops on submit, is clamped to 0–600000 ms and keeps counting in a hidden tab. Submissions use a stable client `attemptId` on retry and disable **Next** until the API confirms. **Practice again** starts a new Drill Session exactly like **Start Practice Drill**. On `404 pattern_not_found` mid-drill, show `This word was deleted.` as an alert, record nothing and keep **Next** disabled; **Leave drill** returns to the Deck.
- **Stats (View):** copy, empty-state rules and formatting are in `docs/requirements.md` §5.6. Formatting lives in `src/lib/format.ts`: accuracy as a whole percentage (`formatPercent`), average solve time as seconds with one decimal (`formatSeconds`), or `—` when `null`. Never show stale numbers after a failed request; fetch stats again on every open.
- **Accessibility:** label every input, Enter submits, feedback and errors use `role="status"` / `role="alert"`, correct/incorrect is not conveyed by colour alone, and charts have an accessible table alternative. Focus moves as specified in `docs/requirements.md`: back to the saved result after saving, to the next row or empty state after deleting, and to the answer input when a new question appears.
- **Rendering and layout:** render words, Clue Notes and Tags as text; HTML in a Clue Note is displayed as characters and never executed (no `dangerouslySetInnerHTML`). Long words and Tags wrap or truncate with a `title` and never overflow the layout. The app targets desktop browsers; no mobile-specific layout, touch gestures or offline/PWA sync.
- **Word list attribution:** none. The bundled word list is a small project-local list, so `App.tsx` renders no ENABLE or third-party footer line.

## Rules for reuse

- Pure helpers (drill selection and prompts with injected RNG, client-side search validation, formatting, hash parsing) live in `src/lib/` and are tested directly; views import them instead of duplicating rules.
- Shared UI (confirm dialog, accuracy bar chart with accessible table, status/retry message) lives in `src/components/`.
- API calls, error parsing and response types live only in `src/api.ts`; views do not call `fetch` directly.
- Do not create a shared workspace package or copy API types into a new file; mirror changes in `apps/web/src/api.ts` when the backend contract changes.
