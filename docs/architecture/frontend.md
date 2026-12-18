# Frontend

`apps/web` — React 19, TypeScript, Vite, Tailwind CSS 4. The rationale for each decision is in `decisions.md`; user stories, exact UI copy and acceptance criteria are in `docs/requirements.md`.

## Current implementation

- `src/main.tsx` renders `src/App.tsx`, which provides the hash-based Solver/Deck/Practice/Stats navigation. Solver is the default; Deck, Practice, and Stats are placeholders pending their stories.
- `src/views/SolverPage.tsx` implements explicit Mask/Letter Pool search, Saved markers, and the inline Save to Deck form. Search calls `GET /api/search`; saved markers load through `GET /api/patterns`; saving uses `POST /api/patterns`.
- `src/api.ts` provides the shared typed request helper, `ApiError`, and the version/search/pattern API functions.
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
  App.tsx                 header, navigation, hash routing, layout, placeholders
  api.ts                  request<T> helper, ApiError, current endpoint functions and types
  views/
    SolverPage.tsx        search, saved markers, inline save form
  components/
    StatusMessage.tsx     status/alert and optional retry button
  lib/
    search.ts             client-side search validation
    route.ts              hash parsing and navigation metadata
  test/setup.ts
```

Deck, Practice, and Stats view modules and their helpers will be added with their stories.

Unit tests live next to the files they test (`*.test.ts(x)`). `e2e/solver.spec.ts` runs through the real browser, Vite proxy, Express API, and test database: it checks Mask search, the seeded `SLATE` marker, and saving `ABLE` across a page reload. Playwright runs this mutating scenario with one worker against a reset test database.

## Structure and rules

- **Navigation and routing:** the active view lives in `location.hash`: `#solver`, `#deck`, `#practice`, `#stats`. Solver is the default view and an unknown hash opens Solver. Listen for `hashchange`; no router library. The header links Solver, Deck, Practice and Stats, and the active view has `aria-current="page"`.
- **API calls:** use relative `/api/...` URLs only (Vite proxies them in development; same origin in production). `src/api.ts` has one shared `request<T>` helper that parses the success envelope, turns `{ error: { code, message } }` into a typed `ApiError` with `status`, `code` and `message`, and supports `AbortSignal`. Current endpoint functions are version, search, list patterns, and save pattern; add endpoint functions as the remaining stories are implemented. Keep request and response types in `api.ts`, mirroring `backend.md` manually. Do not cache API results across view changes.
- **State and data fetching:** React state, props and small hooks only; no global store, context or cache library. The implemented Solver fetches saved patterns on mount so it can mark matching search results; a failed deck fetch is ignored and does not block search. Search and save state stay local to `SolverPage`; request counters and `AbortController`s prevent stale search/deck responses from replacing current state. Deck, Practice and Stats data flows belong to later stories.
- **Async states:** implemented Solver fetches show loading feedback and disable the relevant submit control. Search clears stale results while loading or after an error; its Retry uses the normalized query snapshot from the failed request, not the current input values. Save retries keep the entered Clue Note and Tag. Exact copy and required states are in `docs/requirements.md` §5.2–5.3.
- **Forms:** controlled React forms with `useState` and explicit submit handlers; no form library. Search runs only on explicit **Search**, never live or type-ahead; `lib/search.ts` removes all `\s`, validates characters before the 15-character limit, uppercases the query, and rejects an empty query without sending a request. One-character input is valid. The inline save form shows the DictionaryWord as read-only text and only exposes optional Clue Note and Tag inputs. Blank values are sent as `null`.
- **UI and dialog:** Tailwind utility classes only; no UI component library. `components/StatusMessage.tsx` provides status/alert regions and an optional Retry button. The delete confirmation dialog is not implemented yet; it belongs to the Deck story.
- **Practice Drill and Stats:** these views are currently placeholders. Their Drill Session, attempts, chart, formatting and fetching rules in `docs/requirements.md` and `data-model.md` are requirements for later implementation, not current frontend behavior.
- **Accessibility:** implemented inputs have labels and search submits with Enter. Neutral/loading/success feedback uses `role="status"`; validation and request failures use `role="alert"`. After a successful save, focus returns to that result. Delete focus handling, Practice feedback/focus, and accessible chart tables will be implemented with their respective views.
- **Rendering and layout:** Solver renders DictionaryWords as text and displays the saved word in the form as text, never HTML (`dangerouslySetInnerHTML` is not used). Deck rendering and long Tag wrapping/truncation belong to the Deck story. The app targets desktop browsers; no mobile-specific layout, touch gestures or offline/PWA sync.
- **Word list attribution:** none. The bundled word list is a small project-local list, so `App.tsx` renders no ENABLE or third-party footer line.

## Rules for reuse

- Pure helpers (drill selection and prompts with injected RNG, client-side search validation, formatting, hash parsing) live in `src/lib/` and are tested directly; views import them instead of duplicating rules.
- Shared UI (confirm dialog, accuracy bar chart with accessible table, status/retry message) lives in `src/components/`.
- API calls, error parsing and response types live only in `src/api.ts`; views do not call `fetch` directly.
- Do not create a shared workspace package or copy API types into a new file; mirror changes in `apps/web/src/api.ts` when the backend contract changes.
