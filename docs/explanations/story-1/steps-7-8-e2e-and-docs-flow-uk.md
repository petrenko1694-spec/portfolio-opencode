# Story 1: як працюють кроки 7–8 — E2E шлях і документація

Кроки 7–8 не додають нових API endpoint-ів чи поведінки Solver. Крок 7 перевіряє вже реалізовані дії у справжньому браузері з реальними Vite, Express і Postgres. Крок 8 описує поточну архітектуру та тестові рішення в документації.

## Крок 7: Playwright проходить шлях від браузера до Postgres

### 1. `npm run test:e2e` готує ізольовану тестову БД

Root script у `package.json` виконує послідовно:

```text
npm run db:reset
  → node --env-file-if-exists=.env apps/api/src/scripts/reset.ts
  → node --env-file-if-exists=.env ... Playwright CLI
```

Файл `apps/api/src/scripts/reset.ts` вимагає `TEST_DATABASE_URL`, створює тимчасовий `pg.Pool` і видаляє таблиці застосунку. Це скидає лише тестову гілку БД, не локальну чи production.

Після цього `playwright.config.ts`:

- перевіряє, що `TEST_DATABASE_URL` заданий;
- запускає API як окремий процес і передає йому цей URL під назвою `DATABASE_URL`;
- встановлює для API `reuseExistingServer: false`, щоб випадково не під’єднатися до dev API;
- локально може перевикористати Vite, але в CI запускає новий frontend;
- запускає тести послідовно: `fullyParallel: false`, `workers: 1`.

### 2. API стартує, мігрує та засіває БД до приймання запитів

Playwright чекає, поки API endpoint `/api/version` стане доступним. У `apps/api/src/server.ts` прямий запуск викликає `startServer()`. Перед `app.listen()` він запускає:

```text
initializeDatabase(getPool())
  → applyMigrations(pool)
  → seedStarterPack(pool, readStarterPack())
```

`initializeDatabase()` і `seedStarterPack()` знаходяться в `apps/api/src/db/seed.ts`. На чистій БД `app_meta` ще не містить `starter_pack_seeded`, тож у транзакції додаються 15 Starter Pack WordPatterns і marker. Після завершення API починає слухати порт. У результаті перший `GET /api/patterns` від браузера вже бачить Starter Pack.

### 3. Playwright відкриває Solver і читає колоду

Тест `e2e/solver.spec.ts` працює через fixture `page` — це справжній Chromium. Він відкриває `/`, перевіряє Solver і чекає браузерний `GET /api/patterns`.

Виклик проходить так:

```text
page.goto('/')
  → React App (`apps/web/src/App.tsx`)
  → SolverPage (`apps/web/src/views/SolverPage.tsx`)
  → useEffect → fetchPatterns(signal) (`apps/web/src/api.ts`)
  → GET /api/patterns через Vite proxy
  → Express patterns route
  → repository.listPatterns()
  → Postgres word_patterns
```

`e2e/solver.spec.ts` читає реальну JSON-відповідь і перевіряє, що на свіжій БД є 15 слів і серед них `SLATE`. Після завершення завантаження Solver тримає слова у `savedWords` і може показувати Saved marker біля результатів пошуку.

### 4. Клік Search проходить через Vite та Express

Функція `searchByMask(page, mask)` у `e2e/solver.spec.ts` заповнює поле Mask і натискає кнопку **Search**. Це запускає звичайний frontend submit:

```text
Playwright click Search
  → SolverPage.handleSearch()
  → validateSearch() у apps/web/src/lib/search.ts
  → SolverPage.runSearch(query)
  → searchWords(query) у apps/web/src/api.ts
  → GET /api/search?mask=...
```

У dev тесті браузер звертається до Vite. Проксі в `apps/web/vite.config.ts` пересилає `/api/*` до Express.

На сервері:

```text
createApp() у apps/api/src/app.ts
  → createSearchRouter(dictionaryWords) у apps/api/src/routes/search.ts
  → validateSearchQuery() у apps/api/src/validation.ts
  → findDictionaryWords() у routes/search.ts
  → JSON { words, truncated }
```

Пошук зіставляє Mask із `dictionaryWords`, уже завантаженим у пам’ять з `apps/api/assets/words.txt`. Він не читає і не змінює Postgres. Для `_ A _ _ T` тест перевіряє реальну відповідь `HABIT`, `PAINT`, `WAIST` саме в такому порядку та що `truncated` — `false`.

Потім тест шукає `SLATE`. `GET /api/patterns` вже додав це слово у `savedWords`, тож рядок показує `Saved`, а його **Save to Deck** button вимкнений.

### 5. Клік Save to Deck створює рядок у БД

Наступний пошук знаходить `ABLE`. На свіжій базі це слово відсутнє в Starter Pack, тому кнопка **Save to Deck** відкрита:

```text
Playwright click Save to Deck
  → форма Save ABLE to your deck
  → click Save
  → SolverPage.handleSave()
  → savePattern({ word, clueNote, tag }) у apps/web/src/api.ts
  → POST /api/patterns із JSON тілом
  → Vite proxy
  → Express patterns route
  → validateNewPattern()
  → repository.createPattern()
  → INSERT ... ON CONFLICT (word) DO NOTHING RETURNING ...
  → Postgres word_patterns
```

У production `repository.createPattern()` реалізований у `apps/api/src/repositories/patterns.ts`. Новий рядок отримує серверні `id` і `created_at`; API обчислює `length` із `word` та відповідає `201 { pattern }`. Frontend оновлює `savedWords`, показує `Saved to your deck.` і переводить фокус на рядок результату.

### 6. Reload доводить, що Saved marker читається з Postgres

Тест перезавантажує сторінку, знову чекає `GET /api/patterns`, потім шукає `ABLE`. Після reload локальний React state порожній, тож Saved marker може з’явитися тільки після успішного читання збереженого WordPattern з Postgres. Тест перевіряє marker і вимкнену кнопку.

У CI Playwright може повторити тест після помилки. Якщо попередня спроба вже встигла зберегти `ABLE`, нова спроба розпізнає його в GET-відповіді, перевіряє, що він Saved, і далі повторює перевірку reload. Для першого запуску після `db:reset` очікується рівно 15 початкових записів; якщо `ABLE` лишився від невдалої спроби — 16.

## Крок 8: документація про поточну реалізацію

Крок 8 не змінює виконання застосунку. Він узгоджує короткий опис системи та пояснення з фактичною реалізацією:

- `docs/architecture/README.md` — що вже реалізовано в API та Solver, а що залишається заглушками;
- `docs/architecture/backend.md` — поточні API endpoint-и та ізоляція Playwright від dev БД;
- `docs/architecture/frontend.md` — реальні frontend модулі, стан Solver та E2E сценарій;
- `docs/architecture/decisions.md` — чому E2E серіалізовані, API сервер не перевикористовується, а локальний Vite може бути перевикористаний;
- `docs/development.md` — актуальна структура, frontend/API взаємодія, Playwright запуск і troubleshooting;
- `docs/explanations/starter-pack-seeding.md` — пояснення сіду з актуальними Saved markers і шляхами E2E.

## Файли та функції кроків 7–8

| Файл | Функції / відповідальність |
| --- | --- |
| `package.json` (root) | `test:e2e` спершу запускає `db:reset`, потім Playwright CLI. |
| `apps/api/src/scripts/reset.ts` | `main()` скидає тестові таблиці через `TEST_DATABASE_URL`. |
| `playwright.config.ts` | Перевіряє `TEST_DATABASE_URL`, налаштовує web servers, один worker, послідовні запуски й CI retries. |
| `e2e/solver.spec.ts` | `searchByMask()`, `waitForSavedWords()` і сценарій search → seeded marker → save → reload. |
| `apps/api/src/server.ts` | `startServer()` ініціалізує БД до `app.listen()`. |
| `apps/api/src/db/seed.ts` | `initializeDatabase()`, `seedStarterPack()` мігрують і сіють Starter Pack один раз. |
| `apps/web/src/views/SolverPage.tsx` | UI handlers `handleSearch()` / `handleSave()` та Saved markers. |
| `apps/web/vite.config.ts` | Проксі браузерних `/api` запитів до Express у dev. |
| `apps/api/src/routes/search.ts` | Серверний пошук у словнику в пам’яті. |
| `apps/api/src/routes/patterns.ts` | Читання та створення WordPattern через Repository. |
| `apps/api/src/repositories/patterns.ts` | SQL запити до Postgres для WordPattern. |
