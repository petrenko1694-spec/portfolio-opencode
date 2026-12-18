# Frontend

`apps/web` — React 19, TypeScript, Vite, Tailwind CSS 4. The rationale for each decision is in `decisions.md`; user stories, exact UI copy and acceptance criteria are in `docs/requirements.md`.

## Current implementation

- `src/main.tsx` renders `src/App.tsx`, which provides the hash-based Solver/Deck/Practice/Stats navigation. Solver is the default; Solver and Deck are implemented, while Practice and Stats remain placeholders.
- `src/views/SolverPage.tsx` implements explicit Mask/Letter Pool search, Saved markers, and the inline Save to Deck form. Search calls `GET /api/search`; saved markers load through `GET /api/patterns`; saving uses `POST /api/patterns`.
- `src/views/DeckPage.tsx` lists saved WordPatterns from `GET /api/patterns` and supports confirmed deletion through `DELETE /api/patterns/:id`.
- `src/api.ts` provides the shared typed request helper, `ApiError`, and the version/search/pattern API functions; it skips JSON parsing for `204` responses.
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
  App.tsx                 header, navigation, hash routing, layout, Practice/Stats placeholders
  api.ts                  request<T> helper, ApiError, current endpoint functions and types
  views/
    SolverPage.tsx        search, saved markers, inline save form
    DeckPage.tsx          saved deck listing and delete confirmation
  components/
    StatusMessage.tsx     status/alert and optional retry button
  lib/
    search.ts             client-side search validation
    route.ts              hash parsing and navigation metadata
  test/setup.ts
```

Practice and Stats view modules and their helpers will be added with their stories.

Unit tests live next to the files they test (`*.test.ts(x)`). `e2e/solver.spec.ts` runs through the real browser, Vite proxy, Express API, and test database: it checks Mask search, the seeded `SLATE` marker, and saving `ABLE` across a page reload. `e2e/deck.spec.ts` verifies the Deck confirmation and delete flow using `ABLE` without deleting Starter Pack entries. Playwright runs mutating scenarios with one worker against a reset test database.

## Structure and rules

- **Navigation and routing:** the active view lives in `location.hash`: `#solver`, `#deck`, `#practice`, `#stats`. Solver is the default view and an unknown hash opens Solver. Listen for `hashchange`; no router library. The header links Solver, Deck, Practice and Stats, and the active view has `aria-current="page"`.
- **API calls:** use relative `/api/...` URLs only (Vite proxies them in development; same origin in production). `src/api.ts` has one shared `request<T>` helper that parses the success envelope, turns `{ error: { code, message } }` into a typed `ApiError` with `status`, `code` and `message`, and supports `AbortSignal`. It skips `response.json()` for `204`. Endpoint functions cover version, search, pattern listing/creation, and pattern deletion. Keep request and response types in `api.ts`, mirroring `backend.md` manually. Do not cache API results across view changes.
- **State and data fetching:** React state, props and small hooks only; no global store, context or cache library. Solver fetches saved patterns on mount so it can mark matching search results; a failed deck fetch is ignored and does not block search. Deck fetches the deck when opened and keeps loading, error, retry, and delete state locally. Each view ignores stale responses with an abort signal or request ID.
- **Async states:** Solver and Deck fetches show loading feedback and disable relevant controls. Search clears stale results while loading or after an error; its Retry uses the normalized query snapshot from the failed request, not the current input values. Save retries keep the entered Clue Note and Tag. Deck distinguishes load errors from an empty deck, retries failed loads, and preserves a row when deletion fails. Exact copy and required states are in `docs/requirements.md` §5.2–5.3.
- **Forms:** controlled React forms with `useState` and explicit submit handlers; no form library. Search runs only on explicit **Search**, never live or type-ahead; `lib/search.ts` removes all `\s`, validates characters before the 15-character limit, uppercases the query, and rejects an empty query without sending a request. One-character input is valid. The inline save form shows the DictionaryWord as read-only text and only exposes optional Clue Note and Tag inputs. Blank values are sent as `null`.
- **UI and dialog:** Tailwind utility classes only; no UI component library. `components/StatusMessage.tsx` provides status/alert regions and an optional Retry button. `DeckPage` uses a native `<dialog>` for delete confirmation; Cancel sends no request.
- **Practice Drill and Stats:** these views are currently placeholders. Their Drill Session, attempts, chart, formatting and fetching rules in `docs/requirements.md` and `data-model.md` are requirements for later implementation, not current frontend behavior.
- **Accessibility:** implemented inputs have labels and search submits with Enter. Neutral/loading/success feedback uses `role="status"`; validation and request failures use `role="alert"`. After a successful save, focus returns to that result. Deck rows and the empty state are focusable containers so focus can move after deletion. Practice feedback/focus and accessible chart tables will be implemented with their respective views.
- **Rendering and layout:** Solver renders DictionaryWords as text and displays the saved word in the form as text, never HTML (`dangerouslySetInnerHTML` is not used). Deck renders words, Clue Notes and Tags as text; long content wraps and has a `title`. The app targets desktop browsers; no mobile-specific layout, touch gestures or offline/PWA sync.
- **Word list attribution:** none. The bundled word list is a small project-local list, so `App.tsx` renders no ENABLE or third-party footer line.

## Rules for reuse

- Pure helpers (drill selection and prompts with injected RNG, client-side search validation, formatting, hash parsing) live in `src/lib/` and are tested directly; views import them instead of duplicating rules.
- Shared UI such as status/retry feedback lives in `src/components/`; the Deck delete dialog is local to `DeckPage`, while the planned accessible accuracy charts will live in shared components.
- API calls, error parsing and response types live only in `src/api.ts`; views do not call `fetch` directly.
- Do not create a shared workspace package or copy API types into a new file; mirror changes in `apps/web/src/api.ts` when the backend contract changes.
