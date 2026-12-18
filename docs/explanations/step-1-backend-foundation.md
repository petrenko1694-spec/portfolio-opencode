# Як працює Step 1 — Backend foundation

## Головне

Step 1 — це фундамент бекенду, на який спираються наступні кроки (передусім Story 1: пошук у Solver (View) і збереження слова в Deck (View)).

У цьому кроці ще **немає**:

- маршрутів `GET /api/search`, `GET /api/patterns`, `POST /api/patterns`, `DELETE /api/patterns/:id`;
- нових екранів або кнопок у React;
- HTTP-запиту, який читає або записує `word_patterns` через браузер.

Що **вже є**:

- `createApp(...)` — єдина функція, яка збирає Express-застосунок;
- централізований формат помилок `{ error: { code, message } }` і `errorHandler`;
- завантаження `DictionaryWord` з `apps/api/assets/words.txt` у пам'ять;
- валідатори `validateSearchQuery()` і `validateNewPattern()`;
- інтерфейс `Repository` і лінива Postgres-реалізація для `word_patterns`;
- фейковий репозиторій і фіксований словник для тестів.

Тому зараз єдиний реальний запит із браузера — це `GET /api/version`. Він не звертається до Postgres. Решта модулів Step 1 підключиться до HTTP-маршрутів у Step 2 (пошук) і Step 3 (`patterns`).

## Загальна схема

### Що реально працює зараз

```text
Браузер (React)
  └─ apps/web/src/App.tsx
       └─ useEffect() → fetchVersion()
            └─ apps/web/src/api.ts → fetch('/api/version')
                 └─ Vite proxy у dev / той самий Express у production
                      └─ apps/api/src/server.ts
                           └─ app = createApp({ repository, dictionaryWords })
                                ├─ express.json({ limit: '10kb' })
                                ├─ versionRouter: GET /api/version → { name, version }
                                ├─ невідомий /api/... → 404 { error: { code: 'not_found', … } }
                                └─ errorHandler (400 / 413 / 500 у форматі error-envelope)
```

Жоден із цих кроків не викликає `getPool()`, тому для `GET /api/version` база даних не потрібна.

### Як це виглядатиме після Step 2–3 (заплановано)

```text
Клік Search або Save to Deck у браузері
  └─ React → fetch('/api/search') або fetch('/api/patterns')
       └─ Express-маршрут (Step 2 / Step 3)
            ├─ validateSearchQuery() → пошук у dictionaryWords (пам'ять)
            └─ validateNewPattern() → repository.createPattern()
                 └─ getPool() → pg.Pool → Postgres (таблиця word_patterns)
```

Важливо: ці два маршрути ще не підключені. Зараз запит на `/api/search` або `/api/patterns` потрапляє в `/api`-fallback і отримує `404 not_found` (хоча некоректний JSON або тіло понад 10 KB відхиляє ще глобальний JSON-парсер).

## Що відбувається на старті API

Старт відбувається при імпорті `apps/api/src/server.ts` (у тестах) або при запуску файлу як основного (`npm run dev` / `npm start`).

### 1. Імпорт `server.ts` і створення `app`

```ts
export const app = createApp({
  repository: createPostgresPatternsRepository(getPool),
  dictionaryWords: readDictionaryWords(),
});
```

Під час цього виконуються три речі.

#### `readDictionaryWords()` — словник у пам'яті

Файл: `apps/api/src/dictionary.ts`.

- `dictionaryPath = new URL('../assets/words.txt', import.meta.url)` вказує на `apps/api/assets/words.txt` і з `src/`, і з `dist/`.
- `readDictionaryWords()` читає файл через `readFileSync()` і передає вміст у `parseDictionaryWords()`.
- `parseDictionaryWords(contents)`:
  - розбиває текст на рядки;
  - робить `trim()` і `toUpperCase()`;
  - залишає лише слова, що відповідають `^[A-Z]{2,15}$`;
  - прибирає дублікати через `Set`;
  - зберігає порядок файлу.

Результат — масив із 300 слів у пам'яті. Він передається в `createApp({ dictionaryWords })` і в Step 2 використовуватиметься для пошуку. У тестах замість реального файлу передається маленький фіксований `dictionaryWords` із `apps/api/src/test/dictionary.ts`.

#### `createPostgresPatternsRepository(getPool)` — репозиторій без підключення до БД

Файл: `apps/api/src/repositories/patterns.ts`.

Фабрика приймає **функцію-обгортку** `getPool: () => Pool`, а не готовий `Pool`. Вона створює об'єкт із методами:

- `listPatterns()` — SELECT рядків із `word_patterns`;
- `createPattern(input)` — INSERT нового рядка.

`getPool()` викликається **тільки всередині** цих методів. Тому виклик `createPostgresPatternsRepository(getPool)` під час імпорту `server.ts`:

- не читає `process.env.DATABASE_URL`;
- не створює `pg.Pool`;
- не відкриває мережеве з'єднання.

Саме тому `server.test.ts` може імпортувати `app` і тестувати `/api/version` без бази даних і без `.env`.

#### `createApp({ repository, dictionaryWords })` — збірка Express

Файл: `apps/api/src/app.ts`.

```ts
export function createApp({ repository, dictionaryWords }: CreateAppOptions): Express {
  void repository;
  void dictionaryWords;

  const app = express();
  app.use(express.json({ limit: '10kb' }));
  app.use('/api', versionRouter);
  app.use('/api', (request, response) => {
    response.status(404).json({
      error: {
        code: 'not_found',
        message: `Route ${request.method} ${request.originalUrl} not found.`,
      },
    });
  });
  app.use(errorHandler);

  return app;
}
```

Порядок middleware важливий:

1. `express.json({ limit: '10kb' })` — парсить JSON-тіло до 10 KB на всіх маршрутах. Помилки парсингу потрапляють у `errorHandler`.
2. `versionRouter` на префіксі `/api` — обробляє `GET /api/version`.
3. `/api`-fallback — відповідає JSON-помилкою `404 not_found` для будь-якого невідомого `/api`-маршруту або непідтриманого методу.
4. `errorHandler` — останній, із чотирма аргументами, тому Express сприймає його як error-middleware.

`repository` і `dictionaryWords` поки що не використовуються маршрутами. Рядки `void repository; void dictionaryWords;` тимчасові: вони задовольняють `noUnusedParameters` у строгому TypeScript і не створюють фейкових маршрутів. У Step 2–3 ці залежності почнуть використовуватися.

### 2. `versionRouter` читає `package.json`

Файл: `apps/api/src/routes/version.ts`.

При імпорті модуля:

- `readFileSync(new URL('../../package.json', import.meta.url), 'utf8')` читає `apps/api/package.json`;
- `JSON.parse(...)` зберігає `packageInfo` з полями `name` і `version`.

Обробник:

```ts
versionRouter.get('/version', (_request, response) => {
  response.json({ name: packageInfo.name, version: packageInfo.version });
});
```

Оскільки `versionRouter` підключений у `app.ts` на `/api`, повний шлях — `GET /api/version`. Відповідь: `{ "name": "api", "version": "0.1.0" }`.

### 3. `startServer()` — запуск тільки як основного файлу

Файл: `apps/api/src/server.ts`.

```ts
if (import.meta.main) {
  await startServer();
}
```

`import.meta.main` дорівнює `true` лише тоді, коли `server.ts` (або скомпільований `dist/server.js`) запущено напряму, а не імпортовано тестом.

`startServer()`:

1. Визначає порт: `process.env.PORT`, потім `API_PORT`, потім `3001`.
2. Викликає `initializeDatabase(getPool())` із `apps/api/src/db/seed.ts`.
   - `getPool()` перевіряє `DATABASE_URL` і створює `pg.Pool`.
   - `initializeDatabase()` спочатку застосовує SQL-міграції, потім один раз сіє `Starter Pack`.
   - Детально цей процес описано в [`starter-pack-seeding.md`](./starter-pack-seeding.md).
3. У production-збірці (`dist/`) додає `serveFrontend(app, webDist)`:
   - `express.static(distDir)` віддає статичні файли з `apps/web/dist`;
   - для будь-якого GET не під `/api` повертає `index.html`, щоб React сам вирішив, який екран показати.
   - `/api`-маршрути залишаються за Express, бо fallback для `/api` зареєстрований раніше.
4. Викликає `app.listen(port)`.
5. Якщо щось впало — пише `safeErrorMessage(error)`, ставить `process.exitCode = 1` і закриває пул через `closePool()`.

У dev-режимі Express не віддає фронтенд: його віддає Vite, а `/api` проксіюється на Express.

## Сьогоднішній шлях від браузера до сервера

### Крок 1 — сторінка відкривається

Файл: `apps/web/src/App.tsx`.

Компонент `App()` рендерить стартову сторінку. У `useEffect()` він створює `AbortController` і викликає:

```ts
fetchVersion(controller.signal)
  .then((info) => setApiStatus({ state: 'connected', info }))
  .catch((error: unknown) => {
    if (controller.signal.aborted) return;
    // показати помилку
  });
```

Тут ще немає кліку: запит відправляється автоматично після монтування компонента. `AbortController` скасовує запит, якщо компонент розмонтовується.

### Крок 2 — `fetchVersion()` робить HTTP-запит

Файл: `apps/web/src/api.ts`.

```ts
const response = await fetch('/api/version', { signal });

if (!response.ok) {
  throw new Error(`Request failed with status ${response.status}`);
}

return (await response.json()) as VersionInfo;
```

URL відносний (`/api/version`), тому CORS не потрібен.

- **У dev:** браузер звертається до Vite (`http://localhost:5173`). `apps/web/vite.config.ts` проксіює всі запити, що починаються з `/api`, на `http://localhost:3001` (або на `API_PORT`).
- **У production:** Express віддає і фронтенд, і API з одного походження, тому той самий відносний URL одразу потрапляє в Express.

### Крок 3 — запит проходить middleware Express

Файл: `apps/api/src/app.ts`.

Для `GET /api/version`:

1. `express.json({ limit: '10kb' })` не бачить тіла запиту й пропускає далі.
2. `versionRouter` (змонтований на `/api`) бачить `GET /version` і викликає свій обробник.
3. Обробник повертає `200` і JSON `{ name, version }`.
4. Якби маршрут не збігся, спрацював би `/api`-fallback із `404 not_found`.
5. Якби будь-який обробник кинув помилку, вона потрапила б у `errorHandler`.

### Крок 4 — браузер отримує відповідь

`fetchVersion()` перевіряє `response.ok` і повертає розпарсений JSON. `App.tsx` оновлює `apiStatus` на `{ state: 'connected', info }` і показує:

```text
Connected to api v0.1.0
```

Якщо запит не вдався, показується `Cannot reach the API` з деталями помилки.

### Де тут дані на сервері?

У цьому потоці даних у Postgres немає:

- `/api/version` не викликає `repository`;
- `versionRouter` не звертається до `word_patterns`;
- тому запит працює навіть без запущеної бази або без `DATABASE_URL` (у тестах).

Дані в Postgres з'являються під час старту API завдяки існуючому `initializeDatabase()` (міграції + сід), а не через браузерний клік.

## Обробка помилок

Файл: `apps/api/src/errors.ts`.

Усі помилки API повертаються в одному форматі:

```json
{
  "error": {
    "code": "invalid_request",
    "message": "Request body must be valid JSON."
  }
}
```

### `AppError`

Клас `AppError` описує очікувану помилку маршруту:

```ts
throw new AppError(409, 'duplicate_word', 'That word is already in your deck.');
```

Він зберігає:

- `status` — HTTP-статус;
- `code` — один із документованих кодів `ErrorCode`;
- `message` — людське повідомлення.

`ErrorCode` містить усі 11 кодів із контракту: `invalid_request`, `invalid_query`, `invalid_word`, `invalid_clue_note`, `invalid_tag`, `invalid_attempt`, `pattern_not_found`, `not_found`, `duplicate_word`, `payload_too_large`, `internal_error`.

### `errorHandler`

`errorHandler` — єдиний центральний обробник. Він перевіряє помилку в такому порядку:

| Що сталося | Статус | Код | Що повертається |
| --- | --- | --- | --- |
| `error instanceof AppError` | `error.status` | `error.code` | `error.message` |
| `body-parser` не зміг розпарсити JSON (`entity.parse.failed`) | `400` | `invalid_request` | `Request body must be valid JSON.` |
| Тіло більше за 10 KB (`entity.too.large`) | `413` | `payload_too_large` | `Request body must be 10 KB or smaller.` |
| Будь-яка інша помилка | `500` | `internal_error` | `Something went wrong.` |

Додаткові деталі:

- `bodyParserErrorType(error)` дістає поле `type` у помилок `body-parser`.
- Якщо заголовки вже відправлені (`response.headersSent`), `errorHandler` викликає `next(error)` і не намагається переписати відповідь.
- Для непередбачених помилок логується **тільки** `safeErrorMessage(error)` із `apps/api/src/db/pool.ts`, а не сирий об’єкт помилки. `safeErrorMessage()` замінює значення `DATABASE_URL` і `TEST_DATABASE_URL` на `[redacted]`, тому рядки підключення не потрапляють у логи. Сирий `error` може містити додаткові поля з секретами, тому його не логують.
- Express 5 сам передає відхилені проміси з `async`-обробників у `errorHandler`, тому в маршрутах достатньо `throw new AppError(...)`.

Приклади перевіряються в `apps/api/src/errors.test.ts`: `AppError` із синхронного та асинхронного обробника, непередбачена помилка без витоку деталей, редагування секретів у лозі, некоректний JSON, тіло понад 10 KB, невідомий `/api`-маршрут і непідтриманий метод.

## Валідатори

Файл: `apps/api/src/validation.ts`.

Валідатори — чисті функції без Express і без бази даних. Кожна повертає дискримінований результат:

```ts
type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: ErrorCode; message: string };
```

Тобто вони не кидають помилок і не відправляють відповідей. Маршрут у наступних кроках перевіряє `result.ok`; при `false` перетворює результат у `AppError`:

```ts
const result = validateNewPattern(request.body);
if (!result.ok) throw new AppError(400, result.code, result.message);
```

### `validateSearchQuery(query)`

Призначений для майбутнього `GET /api/search`.

Правила:

1. Читаються лише `mask` і `letters`; невідомі query-параметри ігноруються (`readQueryPart()`).
2. Якщо `mask` або `letters` присутнє, але не є рядком (наприклад, повторений параметр дає масив `['A', 'E']` або об’єкт) → `400 invalid_query`.
3. З кожного поля видаляються **всі** пробільні символи за regex `/\s/g` (пробіли, табуляція, новий рядок тощо).
4. Символи перевіряються **до** `toUpperCase()` і лише як ASCII:
   - `mask` — тільки `A–Z`, `a–z` і `_`;
   - `letters` — тільки `A–Z`, `a–z`.
   - Це робиться до верхнього регістру, щоб символи на кшталт `ß` не перетворилися на `SS` і не пройшли перевірку.
5. Спочатку перевіряються символи, потім довжина: понад 15 символів після видалення пробілів → `400 invalid_query`.
6. Один символ (наприклад, `_` або `a`) — валідний запит.
7. Якщо обидва поля порожні або містять лише пробіли → `400 invalid_query`.
8. Успіх повертає нормалізований об’єкт `{ mask: string, letters: string }`: uppercase, без пробілів, відсутнє поле — порожній рядок `''`.

`normalizeSearchPart()` — спільний хелпер для `mask` і `letters`.

### `validateNewPattern(body)`

Призначений для майбутнього `POST /api/patterns`.

Правила:

1. `body` має бути звичайним JSON-об’єктом (`isRecord()`):
   - `null`, масив, примітив, `undefined` → `400 invalid_request`.
2. Перевірка йде строго в порядку **`word` → `clueNote` → `tag`**; перша помилка визначає код.
3. `word` (`normalizeWord()`):
   - відсутнє або не рядок → `invalid_word`;
   - `trim()`, перевірка `^[A-Za-z]{2,15}$` (без внутрішніх пробілів, лише ASCII-літери);
   - потім `toUpperCase()`.
   - Перевірка перед `toUpperCase()` з тієї ж причини: не дати Unicode-літерам розширитися до ASCII.
4. `clueNote` (`normalizeClueNote()`):
   - відсутнє, `null`, порожній або пробільний рядок → `null`;
   - не рядок → `invalid_clue_note`;
   - після `trim()` довше за 280 символів → `invalid_clue_note`;
   - інакше повертається `trim()`-нутий рядок.
5. `tag` (`normalizeTag()`):
   - відсутнє, `null`, порожній або пробільний рядок → `null`;
   - не рядок → `invalid_tag`;
   - `trim()`, потім `toLowerCase()`;
   - довжина 1–30 і відповідність `^[a-z0-9]+(?:-[a-z0-9]+)*$` (літери, цифри, одинарні дефіси між групами);
   - інакше `invalid_tag`.
6. Невідомі поля тіла та клієнтський `length` ігноруються: функція читає лише `body.word`, `body.clueNote`, `body.tag`.
7. Успіх повертає `{ word, clueNote, tag }` із нормалізованими значеннями.

Валідатори поки що не викликаються з HTTP-маршрутів; вони перевіряються напряму в `validation.test.ts`. У Step 2 і Step 3 їх викличуть нові маршрути.

## Репозиторій і дані на сервері

### Типи

Файл: `apps/api/src/repositories/types.ts`.

- `WordPattern` — те, що повертає API: `id`, `word`, `length`, `clueNote`, `tag`, `createdAt`.
- `NewWordPattern` — уже провалідовані дані для створення: `word`, `clueNote`, `tag`.
- `Repository` — контракт сховища:
  - `listPatterns(): Promise<WordPattern[]>`;
  - `createPattern(input: NewWordPattern): Promise<WordPattern | null>`.

`null` від `createPattern()` означає, що слово вже є в колоді (конфлікт унікальності). Маршрут у Step 3 перетворить це на `409 duplicate_word`.

### Postgres-реалізація

Файл: `apps/api/src/repositories/patterns.ts`.

`toWordPattern(row)` перетворює рядок БД у `WordPattern`:

- `id`, `word`, `clueNote`, `tag` — як є;
- `length: row.word.length` — довжина **обчислюється**, а не зберігається в БД;
- `createdAt: row.created_at.toISOString()` — UTC ISO 8601.

`listPatterns()` виконує:

```sql
SELECT id, word, clue_note, tag, created_at
FROM word_patterns
ORDER BY created_at DESC, id DESC
```

Тобто найновіші слова йдуть першими; при однаковому часі — більший `id` перший.

`createPattern(input)` виконує параметризований запит:

```sql
INSERT INTO word_patterns (word, clue_note, tag)
VALUES ($1, $2, $3)
ON CONFLICT (word) DO NOTHING
RETURNING id, word, clue_note, tag, created_at
```

- Значення передаються як `$1`, `$2`, `$3`, а не склеюються в SQL.
- Якщо слово унікальне, `RETURNING` повертає рядок → `toWordPattern(row)`.
- Якщо слово вже існує, `ON CONFLICT DO NOTHING` не вставляє дубль, `rows[0]` відсутній → метод повертає `null`.
- Одночасні спроби зберегти одне слово не створять дубль завдяки унікальному обмеженню `word` і `ON CONFLICT`.

### Пул з'єднань

Файл: `apps/api/src/db/pool.ts`.

- `getPool()` створює `pg.Pool` ліниво, при першому виклику.
- Якщо `DATABASE_URL` відсутній або порожній — кидає `Error('DATABASE_URL is required.')`.
- `closePool()` закриває пул під час завершення.
- `safeErrorMessage(error)` використовується і при старті, і в `errorHandler` для безпечного логування.

Оскільки `createPostgresPatternsRepository(getPool)` не викликає `getPool()` одразу, імпорт `server.ts` не потребує `DATABASE_URL`. Пул створюється лише тоді, коли реальний маршрут викличе `listPatterns()` або `createPattern()`.

### Повний шлях даних, коли маршрути з'являться

**Пошук (Step 2, ще не реалізований):**

```text
Клік Search
  → fetch('/api/search?mask=...&letters=...')
  → route GET /api/search
  → validateSearchQuery(request.query)
  → якщо помилка: throw new AppError(400, 'invalid_query', ...)
  → пошук серед dictionaryWords у пам'яті
  → 200 { words, truncated }
```

Тут Postgres не задіяний: `DictionaryWord` — це статичний список у пам'яті.

**Збереження слова (Step 3, ще не реалізований):**

```text
Клік Save to Deck / Submit форми
  → fetch('/api/patterns', { method: 'POST', body: JSON.stringify(...) })
  → express.json({ limit: '10kb' }) парсить тіло
  → route POST /api/patterns
  → validateNewPattern(request.body)
  → якщо помилка: throw new AppError(400, result.code, result.message)
  → repository.createPattern(value)
  → getPool() → pg.Pool
  → INSERT INTO word_patterns ... ON CONFLICT (word) DO NOTHING RETURNING ...
  → рядок → toWordPattern() → 201 { pattern }
  → або null → throw new AppError(409, 'duplicate_word', ...)
```

**Отримання колоди (Step 3, ще не реалізований):**

```text
GET /api/patterns
  → repository.listPatterns()
  → SELECT ... ORDER BY created_at DESC, id DESC
  → 200 { patterns }
```

## Тести, фейки та перевірка без реальної бази

Файл: `apps/api/src/test/fakeRepository.ts`.

`createFakeRepository(options)` повертає in-memory `Repository`, який:

- зберігає патерни в масиві;
- видає `id` автоінкрементом;
- обчислює `length` з `word`;
- формує `createdAt` через `clock()` (можна передати тестовий годинник);
- повертає `null` при дублікаті `word`;
- сортує `listPatterns()` так само, як Postgres: `createdAt` за спаданням, потім `id` за спаданням;
- повертає копії об’єктів, щоб тести не мутували внутрішній стан.

`copyPattern()` і `newestFirst()` — внутрішні хелпери.

Файл: `apps/api/src/test/dictionary.ts`.

Експортує фіксований масив `dictionaryWords` (19 слів), який не залежить від `assets/words.txt`. Він покриває маски (наприклад, `_A__T` → `HABIT`, `PAINT`, `WAIST`), пул літер, сортування за довжиною та A–Z.

Тести Step 1:

| Файл | Що перевіряє |
| --- | --- |
| `apps/api/src/dictionary.test.ts` | `parseDictionaryWords()` фільтрує, нормалізує, дедуплікує, тримає порядок, CRLF; `readDictionaryWords()` читає 300 унікальних слів 2–15 літер. |
| `apps/api/src/validation.test.ts` | Усі правила `validateSearchQuery()` і `validateNewPattern()`: пробіли, регістр, не-рядки, межі 1/15, 2/15, 280/281, 30/31, тег-regex, порядок полів, невідомі поля, `length` ігнорується, non-object → `invalid_request`. |
| `apps/api/src/errors.test.ts` | `AppError` (sync/async), 500 без витоку деталей, редагування секретів у лозі, malformed JSON → 400, тіло >10 KB → 413, невідомий `/api`-маршрут і непідтриманий метод → 404 `not_found`. |
| `apps/api/src/test/fakeRepository.test.ts` | Автоінкремент, `length`, UTC `createdAt`, дублікат → `null`, сортування newest-first, продовження `id` після початкових патернів. |
| `apps/api/src/server.test.ts` | Імпорт `server.ts` працює без `DATABASE_URL` і без підключення до БД; `GET /api/version` повертає `{ name, version }`; невідомий `/api`-маршрут повертає JSON `404 not_found`. |

Існуючі тести `serve-frontend.test.ts`, `db/*.db.test.ts` і тести сіда продовжують працювати. Реальний Postgres для `repositories/patterns.ts` поки не тестується — SQL-інтеграційний тест варто додати разом із маршрутами `patterns` у Step 3.

## Файли та функції Step 1

| Файл | Роль і функції | Статус |
| --- | --- | --- |
| `apps/api/src/app.ts` | `createApp()`, тип `CreateAppOptions`; збирає Express, JSON-парсер, `versionRouter`, `/api`-fallback і `errorHandler`. | новий |
| `apps/api/src/errors.ts` | `ErrorCode`, `ErrorResponseBody`, `AppError`, `errorHandler`, `sendError()`, `bodyParserErrorType()`. | новий |
| `apps/api/src/dictionary.ts` | `parseDictionaryWords()`, `readDictionaryWords()`, шлях `dictionaryPath`. | новий |
| `apps/api/src/routes/version.ts` | `versionRouter` і `GET /version`; читає `package.json`. | новий |
| `apps/api/src/validation.ts` | `ValidationResult`, `validateSearchQuery()`, `validateNewPattern()`, `normalizeSearchPart()`, `normalizeWord()`, `normalizeClueNote()`, `normalizeTag()`, `isRecord()`, `readQueryPart()`, `success()`, `failure()`. | новий |
| `apps/api/src/repositories/types.ts` | `WordPattern`, `NewWordPattern`, `Repository`. | новий |
| `apps/api/src/repositories/patterns.ts` | `createPostgresPatternsRepository()`, `toWordPattern()`, методи `listPatterns()` і `createPattern()`. | новий |
| `apps/api/src/server.ts` | `app = createApp(...)`, `serveFrontend()`, `startServer()`, блок `import.meta.main`. | змінений |
| `apps/api/src/test/dictionary.ts` | Фіксований `dictionaryWords` для тестів. | новий |
| `apps/api/src/test/fakeRepository.ts` | `createFakeRepository()`, `copyPattern()`, `newestFirst()`. | новий |
| `apps/api/src/errors.test.ts` | Тести `errorHandler`, JSON-парсера, 404 і redaction. | новий |
| `apps/api/src/dictionary.test.ts` | Тести парсера й завантаження словника. | новий |
| `apps/api/src/validation.test.ts` | Тести валідаторів пошуку й патернів. | новий |
| `apps/api/src/test/fakeRepository.test.ts` | Тести фейкового репозиторію. | новий |
| `apps/api/src/server.test.ts` | Тести `/api/version` і JSON 404; імпорт без БД. | змінений |
| `apps/api/src/db/pool.ts` | `getPool()` (ліниво), `closePool()`, `safeErrorMessage()`; існуючий модуль, тепер використовується ще й для redaction. | існуючий |
| `apps/api/src/db/seed.ts`, `apps/api/src/db/migrate.ts` | `initializeDatabase()`, `applyMigrations()`, `seedStarterPack()`; викликаються в `startServer()`. | існуючі |
| `apps/api/assets/words.txt` | Джерело 300 `DictionaryWord`. | існуючий |
| `apps/web/src/App.tsx` | `App()`; при монтуванні викликає `fetchVersion()`. | існуючий |
| `apps/web/src/api.ts` | `fetchVersion()`; робить `fetch('/api/version')`. | існуючий |
| `apps/web/vite.config.ts` | Проксіює `/api` на Express у dev-режимі. | існуючий |

## Межі Step 1

- Немає маршрутів `GET /api/search`, `GET /api/patterns`, `POST /api/patterns`, `DELETE /api/patterns/:id`.
- `repository` і `dictionaryWords` поки передаються в `createApp()`, але не використовуються маршрутами.
- Немає жодних змін у фронтенді: сторінка досі стартова, а `GET /api/version` виконується при завантаженні, а не після кліку.
- Валідатори й Postgres-репозиторій готові, але HTTP-маршрути, які їх викличуть, з'являться у Step 2–3.
- Немає реального Postgres-тесту для `repositories/patterns.ts` і немає змін у схемі БД чи міграціях.
- Запис у `word_patterns` через браузер стане можливим лише після Step 3; сід Starter Pack під час старту API існував і раніше та описаний у [`starter-pack-seeding.md`](./starter-pack-seeding.md).
