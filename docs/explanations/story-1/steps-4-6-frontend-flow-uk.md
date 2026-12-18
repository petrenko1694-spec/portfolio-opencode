# Story 1: як працюють кроки 4–6 — від дії в браузері до сервера

Цей документ описує шлях для Solver і Save to Deck: від взаємодії Player у браузері, через frontend-клієнт та HTTP API, до словника або Postgres, а потім назад до інтерфейсу.

## Що вже реалізовано

- **Крок 4:** спільний frontend API-клієнт, валідація пошуку, hash-навігація та спільний компонент status/error.
- **Крок 5:** пошук DictionaryWord, стани завантаження/помилки/порожньої відповіді, Retry, і Saved markers.
- **Крок 6:** inline-форма Save to Deck, POST запит, обробка помилок, оновлення Saved marker і повернення фокусу.

Deck, Practice і Stats поки є сторінками-заглушками. Повний Playwright сценарій пошуку й збереження ще належить до окремого кроку; поточний smoke-тест перевіряє завантаження Solver, а не весь цей шлях.

## 1. Відкриття Solver і навігація

1. `apps/web/src/App.tsx` читає початковий `window.location.hash` і передає його у `parseViewHash()` з `apps/web/src/lib/route.ts`.
2. Якщо hash — `#solver`, `#deck`, `#practice` або `#stats`, вибирається відповідне представлення. Порожній або невідомий hash відкриває Solver. Інші сторінки, крім Solver, поки показують заголовок і повідомлення-заглушку.
3. Посилання в навігації змінює hash браузера. Обробник `hashchange` у `App` повторно викликає `parseViewHash()` і оновлює активний вигляд. Поточне посилання має `aria-current="page"`.
4. Для Solver монтується `SolverPage` з `apps/web/src/views/SolverPage.tsx`.

## 2. Завантаження Saved markers

Під час монтування Solver виконує `fetchPatterns(controller.signal)` з `apps/web/src/api.ts`.

```text
SolverPage useEffect
  → fetchPatterns(signal)
  → request<PatternsResponse>('/api/patterns', { signal })
  → fetch('/api/patterns')
```

У розробці браузер звертається до Vite (`apps/web/vite.config.ts`), а проксі передає `/api/*` до Express. У production frontend і API працюють з одного origin.

На сервері:

1. `apps/api/src/server.ts` створює `app` через `createApp({ repository, dictionaryWords })`.
2. `createApp()` в `apps/api/src/app.ts` монтує `createPatternsRouter(repository)` з `apps/api/src/routes/patterns.ts`.
3. Обробник `GET /patterns` викликає `repository.listPatterns()`.
4. У production це реалізація з `apps/api/src/repositories/patterns.ts`: `createPostgresPatternsRepository(getPool)` передає пул ліниво, а `listPatterns()` виконує запит до `word_patterns`, сортує за `created_at DESC, id DESC` і перетворює рядки в `WordPattern`.
5. Відповідь має формат `200 { "patterns": [...] }`. `request<T>()` розбирає JSON і повертає його frontend-коду.
6. `SolverPage` кладе слова з відповіді в `savedWords: Set<string>`. Коли результати пошуку з’являться, слово з цього набору отримує напис `Saved` та вимкнену кнопку `Save to Deck`.

Якщо колоду прочитати не вдалося, помилка цього початкового запиту не показується і не блокує Solver. Без підтверджених даних слово не позначається як `Saved`; якщо воно насправді вже є в колоді, POST пізніше поверне `409 duplicate_word`.

## 3. Клік Search: пошук у словнику в пам’яті

Player вводить Mask, Letter Pool або обидва значення та надсилає форму кнопкою **Search** чи клавішею Enter. Це звичайна HTML-форма з `onSubmit={handleSearch}` у `SolverPage`.

### Валідація у браузері

1. `handleSearch()` зупиняє стандартне перезавантаження форми, а під час активного збереження ігнорує новий пошук, щоб результат не зник до повернення фокусу.
2. `validateSearch(mask, letters)` з `apps/web/src/lib/search.ts` прибирає всі символи `\s`, перевіряє допустимі ASCII-символи (спочатку символи, потім довжину до 15), переводить літери у верхній регістр і відхиляє порожні поля.
3. Неприпустиме введення не надсилається. Початковий порожній стан показує `Enter a mask, a letter pool, or both.` як `role="status"`; після submit порожніх полів цей самий текст показується як `role="alert"`. Для недозволених символів та надмірної довжини використовуються повідомлення, визначені вимогами.
4. Для валідного введення `handleSearch()` викликає `runSearch(validation.query)`. Збережений query snapshot уже нормалізований і використовується Retry, навіть якщо Player потім змінить поля.

### HTTP і серверна обробка

`runSearch()` встановлює стан `loading`, прибирає попередні результати та запускає `searchWords(query, signal)` з `apps/web/src/api.ts`. Поки запит триває, кнопка Search вимкнена і показується `Searching…`.

`searchWords()` будує URL через `URLSearchParams`, додаючи тільки непорожні `mask`/`letters`, і викликає спільний `request<SearchResponse>()`:

```http
GET /api/search?mask=_A__T
```

Далі шлях такий:

```text
Vite proxy (у dev)
  → Express app: apps/api/src/app.ts
  → createSearchRouter(dictionaryWords): apps/api/src/routes/search.ts
  → validateSearchQuery(request.query): apps/api/src/validation.ts
  → findDictionaryWords(dictionaryWords, query): routes/search.ts
```

`validateSearchQuery()` на сервері повторно перевіряє query parameters, прибирає whitespace, нормалізує регістр і відхиляє некоректні символи, повторені параметри, довжину понад 15 або обидва порожні поля. Якщо дані невалідні, маршрут кидає `AppError(400, 'invalid_query', ...)`; `errorHandler` з `apps/api/src/errors.ts` перетворює його на JSON `{ error: { code, message } }`.

`findDictionaryWords()` переглядає переданий список `dictionaryWords` у пам’яті:

- `matchesMask()` вимагає однакову довжину; `_` — одна будь-яка літера, інші позиції фіксовані;
- `matchesLetterPool()` враховує кількість кожної літери: слово може використовувати підмножину пулу, але не може використати літеру частіше, ніж вона зустрічається у пулі;
- якщо передані обидва критерії, слово має відповідати обом;
- збіги сортуються за довжиною, потім за алфавітом; повертаються перші 200, а `truncated` указує, чи були додаткові.

Словник завантажує `readDictionaryWords()` з `apps/api/src/dictionary.ts` під час ініціалізації `server.ts`. Він читає `apps/api/assets/words.txt`, нормалізує слова і зберігає їх у Express-процесі. Пошук не читає і не змінює Postgres.

Успішна відповідь, наприклад:

```json
{"words":["HABIT","PAINT","WAIST"],"truncated":false}
```

Після відповіді `runSearch()` перевіряє request ID. Якщо це ще актуальний запит, `searchState` переходить у `success`; якщо ні — пізня відповідь ігнорується. При помилці старі результати залишаються прихованими, показується `Search failed.` і Retry повторює саме попередній snapshot.

## 4. Клік Save to Deck: запис WordPattern у Postgres

Для незбереженого результату Player натискає **Save to Deck**. `openSaveForm(word)` у `SolverPage` відкриває форму всередині цього результату: слово показано як текст, а не редаговане поле; доступні поля Clue Note і Tag.

Під час submit:

1. `handleSave()` блокує повторне одночасне надсилання через `savingRef`, вимикає поля/кнопку та показує `Saving…`.
2. Перед відправленням Clue Note і Tag обрізаються по краях; порожнє значення перетворюється на `null`. Рядок довжиною рівно 280 для Clue Note або 30 для Tag залишається допустимим навіть із пробілами навколо, бо raw `maxLength` у полях не обмежує введення до trim.
3. `savePattern({ word, clueNote, tag })` у `apps/web/src/api.ts` формує JSON і надсилає:

   ```http
   POST /api/patterns
   Content-Type: application/json
   ```

4. `express.json({ limit: '10kb' })` у `apps/api/src/app.ts` розбирає тіло. `createPatternsRouter()` у `apps/api/src/routes/patterns.ts` викликає `validateNewPattern()` із `apps/api/src/validation.ts`. Поля перевіряються у порядку `word`, `clueNote`, `tag`; значення нормалізуються, а помилки отримують конкретні коди (`invalid_word`, `invalid_clue_note`, `invalid_tag`).
5. Роут викликає `repository.createPattern(input)`. Postgres-реалізація в `apps/api/src/repositories/patterns.ts` вставляє рядок через параметризований SQL з `ON CONFLICT (word) DO NOTHING RETURNING ...`. Унікальний індекс БД захищає від дублікатів і конкурентних запитів.
6. При успіху сервер обчислює `length` із `word`, перетворює `created_at` на UTC ISO 8601 і повертає `201 { "pattern": WordPattern }`. При дубліката репозиторій повертає `null`, а маршрут відповідає `409 duplicate_word`.
7. `request<T>()` у frontend повертає створений `pattern` або кидає `ApiError` з HTTP status, code і message. `handleSave()` оновлює `savedWords`, закриває форму, показує `Saved to your deck.` і переводить фокус на `<li>` результату.
8. Для `duplicate_word` форма залишається відкритою, слово позначається як `Saved`, а Save-контроли вимикаються. Для `invalid_clue_note`, `invalid_tag` та інших помилок показується відповідне повідомлення, а значення полів зберігаються для повторної спроби.

Поки POST виконується, Search заблоковано як у кнопці, так і в `handleSearch()`. Це зберігає результат у DOM до відповіді і дозволяє повернути фокус після успішного збереження.

## Файли та функції

| Файл | Роль |
| --- | --- |
| `apps/web/src/App.tsx` | Hash-навігація, `hashchange`, перемикання Solver та заглушок. |
| `apps/web/src/lib/route.ts` | `parseViewHash()`, список `navigation`. |
| `apps/web/src/views/SolverPage.tsx` | `handleSearch()`, `runSearch()`, `openSaveForm()`, `handleSave()`; локальний стан, `AbortController`, request ID та фокус. |
| `apps/web/src/lib/search.ts` | `validateSearch()` і текст клієнтських помилок. |
| `apps/web/src/api.ts` | `request<T>()`, `ApiError`, типи, `searchWords()`, `fetchPatterns()`, `savePattern()`. |
| `apps/web/src/components/StatusMessage.tsx` | Доступні `role="status"` / `role="alert"` повідомлення і Retry. |
| `apps/web/vite.config.ts` | Проксі `/api` з браузерного dev-origin до Express. |
| `apps/api/src/server.ts` | Завантаження `dictionaryWords`, створення Express app та Postgres-репозиторію; запуск БД/сервера. |
| `apps/api/src/app.ts` | JSON middleware, монтування API-маршрутів та error handler. |
| `apps/api/src/routes/search.ts` | `createSearchRouter()`, валідація запиту, зіставлення слів і обмеження результатів. |
| `apps/api/src/routes/patterns.ts` | `createPatternsRouter()`, маршрути GET і POST для WordPattern. |
| `apps/api/src/validation.ts` | `validateSearchQuery()` і `validateNewPattern()`. |
| `apps/api/src/repositories/patterns.ts` | SQL читання/створення WordPattern і перетворення DB row у API type. |
| `apps/api/src/errors.ts` | `AppError` і `errorHandler`. |

## Тести цього шляху

- `apps/web/src/App.test.tsx` — hash-навігація і активний пункт меню.
- `apps/web/src/api.test.ts` — URL, AbortSignal, POST JSON та `ApiError`.
- `apps/web/src/lib/search.test.ts`, `route.test.ts` — чисті функції валідації та розбору hash.
- `apps/web/src/views/SolverPage.test.tsx` — пошук, race/retry, Saved marker, save, помилки, focus і граничні значення.
- `apps/api/src/routes/search.test.ts`, `patterns.test.ts` — HTTP-контракти з Supertest та fake repository.
- `apps/api/src/repositories/patterns.db.test.ts` — SQL репозиторію на тестовому Postgres.
