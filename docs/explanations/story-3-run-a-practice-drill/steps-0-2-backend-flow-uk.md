# Story 3: як працюють кроки 0–2 — Drill Top-Up і логування SolveAttempt

Цей документ пояснює, що саме було зроблено в кроках 0–2 плану Story 3 «Run a Practice Drill»:

- **Крок 0** — уточнення контракту в документації (без змін у коді застосунку).
- **Крок 1** — backend-маршрут `POST /api/drill/top-up` для поповнення короткої колоди зі Starter Pack.
- **Крок 2** — backend-маршрут `POST /api/attempts` для ідемпотентного запису `SolveAttempt`.

## Важливо: кнопки Practice Drill у браузері ще немає

На момент завершення кроків 0–2 фронтенд Practice Drill ще не реалізований (це кроки 3–6 плану). `apps/web/src/App.tsx` для `#practice` показує `PlaceholderPage` з текстом «This view is coming soon.». У `apps/web/src/api.ts` ще немає функцій для `POST /api/drill/top-up` або `POST /api/attempts`.

Тому «клік у браузері» нижче описаний як **очікуваний майбутній клієнтський шлях**, коли Practice Drill буде підключений. Сьогодні ті самі HTTP-маршрути реально перевіряються тестами Supertest у `apps/api/src/routes/drill.test.ts` і `apps/api/src/routes/attempts.test.ts`, а SQL та конкурентність — інтеграційними тестами з реальним Postgres у `apps/api/src/repositories/drill.db.test.ts` і `apps/api/src/repositories/attempts.db.test.ts`.

## Крок 0: що змінилося лише в документації

Крок 0 не додав жодного runtime-коду. Він зафіксував правила, які потім реалізували backend і на які спиратимуться фронтенд-кроки:

- `docs/requirements.md` §5.4 та §5.5 — уточнено ланцюжок підготовки Practice Drill (`GET /api/patterns` → за потреби `POST /api/drill/top-up` → повторний `GET /api/patterns`), поведінку Retry, точні тексти й `role="status"`/`role="alert"`, фіксацію таймера й payload, момент показу summary, порядок `added` як у файлі Starter Pack, обмежений алгоритм анаграми та перетворення `patternId` поза межами `int4` на `404 pattern_not_found`.
- `docs/architecture/decisions.md` — запис `2026-12-20 — Story 3 contract clarifications before implementation` із контекстом, рішенням, альтернативами та наслідками.

## Спільна схема запиту на сервері

У режимі розробки Vite проксіює відносні запити `/api/...` з `localhost:5173` на Express `localhost:3001` (див. `apps/web/vite.config.ts`). У production Express віддає і frontend, і API з одного origin.

На старті API в `apps/api/src/server.ts`:

1. `readStarterPack()` із `apps/api/src/db/starterPack.ts` читає `data/seed.json`, розбирає його через `parseStarterPack()` і повертає масив `StarterPackWord[]`. Цей масив передається в `createPostgresPatternsRepository(getPool, readStarterPack())`.
2. `createPostgresAttemptsRepository(getPool)` створює другий Postgres-репозиторій. Обидва розширення об’єднуються в один об’єкт `repository` типу `Repository`.
3. `createApp({ repository, dictionaryWords: readDictionaryWords() })` із `apps/api/src/app.ts` створює Express-застосунок: встановлює `express.json({ limit: '10kb' })`, монтує роутери та `errorHandler`.
4. `startServer()` викликає `initializeDatabase(getPool())` (міграції та seed), а потім запускає HTTP-сервер. Пул створюється ліниво, тому імпорт `server.ts` у тестах не відкриває з’єднання з БД.

У `apps/api/src/app.ts` функція `createApp()` монтує нові роутери поруч із наявними:

```ts
app.use('/api', createPatternsRouter(repository));
app.use('/api', createDrillRouter(repository));
app.use('/api', createAttemptsRouter(repository));
```

## Крок 1: Drill Top-Up — `POST /api/drill/top-up`

### Очікуваний шлях від кліку в браузері

Коли Practice Drill буде реалізований у кроках 3–5, натискання **Start Practice Drill** (або **Practice again**) має виконати ланцюжок:

1. `PracticeDrillPage` викличе `GET /api/patterns` (майбутня функція `fetchPatterns()` уже існує в `apps/web/src/api.ts`).
2. Якщо в колоді вже 5 або більше `WordPattern`, `POST /api/drill/top-up` не викликається взагалі.
3. Якщо слів менше 5, клієнт викличе `POST /api/drill/top-up` (майбутня функція `topUpDrill()` у `apps/web/src/api.ts`), а потім знову `GET /api/patterns`.
4. Якщо після цього слів усе ще менше 5, Practice Drill не стартує й показує `Not enough words to start a drill.`.

Сьогодні цей запит можна надіслати без тіла:

```http
POST /api/drill/top-up
```

### Обробка в Express

1. Запит потрапляє до роутера, створеного `createDrillRouter(repository)` у `apps/api/src/routes/drill.ts`.
2. Обробник `POST /drill/top-up` перевіряє тіло запиту:
   - якщо `request.body === undefined` і при цьому запит має тіло (заголовок `Content-Length > 0` або `Transfer-Encoding`, наприклад не-JSON `Content-Type`), або
   - якщо `request.body` не є звичайним JSON-об’єктом (масив, `null`, примітив),

   то роутер кидає `AppError(400, 'invalid_request', ...)`.
3. Відсутнє тіло, порожнє тіло з `Content-Type: application/json`, `{}` та невідомі поля дозволені. Перевірка `isRecord()` імпортується з `apps/api/src/validation.ts`.
4. Завелике тіло понад 10 KB відсікає ще `express.json({ limit: '10kb' })`; `errorHandler` із `apps/api/src/errors.ts` перетворює це на `413 payload_too_large`. Некоректний JSON дає `400 invalid_request`.
5. Якщо тіло пройшло перевірку, роутер викликає `repository.topUpDeck()`.

### Що робить Postgres-репозиторій

У production `repository.topUpDeck()` — це метод об’єкта з `createPostgresPatternsRepository()` у `apps/api/src/repositories/patterns.ts`:

1. Метод бере клієнта з пулу (`getPool().connect()`) і виконує `BEGIN`.
2. Читає поточні слова колоди: `SELECT word FROM word_patterns`.
3. Обчислює `needed = Math.max(0, 5 - existing.rows.length)`.
4. Викликає чисту функцію `selectTopUpCandidates(starterPack, existingWords, needed)` із того самого файлу. Вона проходить Starter Pack у порядку файлу `data/seed.json`, пропускає слова, які вже є в колоді, і набирає не більше `needed` кандидатів.
5. Для кожного кандидата виконує параметризований запит:

   ```sql
   INSERT INTO word_patterns (word, clue_note, tag)
   VALUES ($1, $2, $3)
   ON CONFLICT (word) DO NOTHING
   RETURNING id, word, clue_note, tag, created_at
   ```

   `ON CONFLICT` захищає від дублікатів, навіть якщо два top-up запити виконуються одночасно. Конфлікт «займає» свій слот і не замінюється іншим словом. У відповідь `added` потрапляють лише рядки, які реально повернув `RETURNING`, у порядку файлу.
6. Кожен вставлений рядок перетворюється функцією `toWordPattern(row)` на API-об’єкт `WordPattern`: `id`, `word`, похідний `length = word.length`, `clueNote`, `tag`, `createdAt` у UTC ISO 8601 через `toISOString()`.
7. Після циклу виконується `COMMIT`. У разі будь-якої помилки — `ROLLBACK`, і помилка передається далі; `client.release()` викликається в `finally`.
8. Роутер відповідає `201 { "added": WordPattern[] }`. Якщо колода вже має 5+ слів, `needed = 0`, кандидатів немає, відповідь `201 { "added": [] }`.

Якщо сталася неочікувана помилка БД, вона проходить до `errorHandler` і повертається як `500 internal_error`; транзакція відкочується, тож жоден рядок не залишається вставленим.

### Тестовий fake-репозиторій

`apps/api/src/test/fakeRepository.ts` містить in-memory `createFakeRepository()`. Його `topUpDeck()` використовує ту саму `selectTopUpCandidates()`, тому порядок файлу, пропуск наявних слів і ліміт до 5 слів збігаються з Postgres-реалізацією. Для unit-тестів роутера `starterPack` передається в опціях `createFakeRepository({ starterPack })`.

## Крок 2: логування SolveAttempt — `POST /api/attempts`

### Очікуваний шлях від кліку в браузері

Коли Practice Drill буде підключений у кроці 5:

1. Гравець вводить відповідь у полі питання й натискає Enter або кнопку Submit.
2. Клієнт прибирає всі пробільні символи (`\s`) з відповіді, переводить її у верхній регістр і порівнює з `word` поточного `WordPattern`.
3. Перший валідний сабміт одразу фіксує повний payload:

   ```json
   {
     "attemptId": "550e8400-e29b-41d4-a716-446655440000",
     "patternId": 12,
     "solved": true,
     "solveTimeMs": 1840,
     "mode": "mask",
     "prompt": "S _ A _ E"
   }
   ```

   `attemptId` генерується через `crypto.randomUUID()`, `solveTimeMs` — із `performance.now()` із затисканням у 0–600000. Retry після помилки має надіслати ідентичний payload із тим самим `attemptId`.
4. Майбутня функція `saveAttempt(input)` у `apps/web/src/api.ts` надішле `POST /api/attempts` із `Content-Type: application/json`. Обидва статуси `201` і `200` означають успішне збереження.

Сьогодні endpoint перевіряється через Supertest і реальний Postgres.

### Валідація перед будь-яким зверненням до БД

1. Запит потрапляє до `createAttemptsRouter(repository)` у `apps/api/src/routes/attempts.ts`.
2. Обробник `POST /attempts` викликає `validateNewAttempt(request.body)` із `apps/api/src/validation.ts`.
3. Якщо тіло не є звичайним JSON-об’єктом (відсутнє, `null`, масив, примітив, не-JSON `Content-Type`), валідатор повертає `invalid_request`. Порожній об’єкт `{}` доходить до перевірки полів.
4. Поля перевіряються строго в порядку `attemptId` → `patternId` → `solved` → `solveTimeMs` → `mode` → `prompt`. Перша помилка повертає `400 invalid_attempt`:
   - `attemptId` — рядок довжиною 1–64, повний збіг із `^[A-Za-z0-9-]+$` (перевіряється повний збіг, щоб `\n` у кінці не проходив);
   - `patternId` — додатне ціле число типу `number`;
   - `solved` — `boolean`;
   - `solveTimeMs` — ціле число від 0 до 600000;
   - `mode` — рівно `"mask"` або `"anagram"`;
   - `prompt` — непорожній після `trim()` рядок довжиною до 60 символів, зберігається без зміни пробілів.

   Невідомі поля, клієнтські `id`, `createdAt` і `length` ігноруються. Валідація завжди відбувається **до** пошуку існуючого `attemptId`, тому невалідний повтор не повертає збережену спробу.

### Обробка в Express і Postgres

1. Якщо валідація не пройшла, роутер кидає `AppError(400, input.code, ...)`, який `errorHandler` перетворює на JSON-помилку.
2. Для валідного запиту роутер викликає `repository.createAttempt(input.value)`.
3. Production-реалізація — `createPostgresAttemptsRepository()` у `apps/api/src/repositories/attempts.ts`:
   - спершу `findAttempt(pool, input.attemptId)` виконує `SELECT ... FROM solve_attempts WHERE attempt_id = $1`. Якщо рядок знайдено, метод повертає `{ attempt, created: false }`, і роутер відповідає `200 { "attempt": ... }`. Це відбувається до будь-якої перевірки `patternId`, тому валідний повтор із іншими полями або неіснуючим `patternId` однаково повертає збережену спробу;
   - для нового `attemptId` перевіряється `if (input.patternId > MAX_INT4) return null;`, де `MAX_INT4 = 2147483647`. Це явно відсікає значення поза межами PostgreSQL `int4`, зокрема exponent-form числа на кшталт `1e21`, які інакше перетворилися б на `"1e+21"` і дали б помилку `22P02`;
   - далі виконується параметризований `INSERT`:

     ```sql
     INSERT INTO solve_attempts (attempt_id, pattern_id, solved, solve_time_ms, mode, prompt)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (attempt_id) DO NOTHING
     RETURNING id, attempt_id, pattern_id, solved, solve_time_ms, mode, prompt, created_at
     ```

   - якщо рядок вставлено, `toSolveAttempt(row)` перетворює `snake_case` у `camelCase` і `created_at` у UTC ISO через `toISOString()`, а метод повертає `{ attempt, created: true }` → роутер відповідає `201 { "attempt": ... }`;
   - у `catch` помилка перевіряється через `postgresErrorCode(error)` із `apps/api/src/repositories/postgresErrors.ts`: коди `23503` (порушення зовнішнього ключа — `WordPattern` видалено або не існує) і `22003` (переповнення `int4`) перетворюються на `null` → `404 pattern_not_found`. Інші помилки прокидаються далі → `500 internal_error`;
   - якщо `INSERT ... ON CONFLICT` не повернув рядка, це означає, що паралельний запит із тим самим `attemptId` встиг вставити спробу першим. Метод ще раз викликає `findAttempt()` і повертає знайдений рядок як `{ created: false }` → `200 { "attempt": ... }`. Якщо рядок усе одно не знайдено, кидається помилка.

4. Отже, два одночасні запити з однаковим `attemptId` створюють рівно один рядок у `solve_attempts`, а відповіді будуть `201` і `200` (у будь-якому порядку).
5. `PATCH` або `DELETE` на `/api/attempts/...` не мають обробників і потрапляють до загального `/api` 404 у `createApp()`, тому повертають `404 not_found`. Спроби в цьому MVP незмінні.

Схема таблиці `solve_attempts` уже була в `apps/api/migrations/001_initial_schema.sql`: унікальний `attempt_id`, зовнішній ключ `pattern_id` із `ON DELETE CASCADE` і колонки `solved`, `solve_time_ms`, `mode`, `prompt`, `created_at`. Нова міграція для кроків 0–2 не знадобилася.

### Тестовий fake-репозиторій

`createFakeRepository()` у `apps/api/src/test/fakeRepository.ts` відтворює ту саму логіку для unit-тестів: спершу шукає існуючий `attemptId`, для нового перевіряє наявність `patternId`, забезпечує унікальність `attempt_id` і повертає `null`, якщо `WordPattern` не знайдено. Метод `listAttempts()` існує лише для перевірок у тестах. Видалення `WordPattern` прибирає пов’язані тестові спроби, як і `ON DELETE CASCADE` у Postgres.

## Межа між HTTP, логікою та БД

```text
Майбутній клік у Practice Drill (кроки 3–5)
   │
   ├── GET /api/patterns ─────────────► routes/patterns.ts → repository.listPatterns()
   │
   ├── POST /api/drill/top-up ────────► routes/drill.ts → validation.ts (isRecord)
   │                                      └─► repository.topUpDeck()
   │                                            └─► repositories/patterns.ts
   │                                                  BEGIN → SELECT → selectTopUpCandidates()
   │                                                  → INSERT ... ON CONFLICT RETURNING → COMMIT
   │
   └── POST /api/attempts ────────────► routes/attempts.ts → validation.ts (validateNewAttempt)
                                          └─► repository.createAttempt()
                                                └─► repositories/attempts.ts
                                                      findAttempt() → int4 guard →
                                                      INSERT ... ON CONFLICT RETURNING →
                                                      findAttempt() / postgresErrorCode()
```

Спільні типи контракту лежать у `apps/api/src/repositories/types.ts`: `WordPattern`, `StarterPackWord`, `SolveAttempt`, `NewSolveAttempt`, `CreateAttemptResult`, `PatternsRepository`, `AttemptsRepository` і `Repository`. Помилки маршрутів проходять через `AppError` та `errorHandler` із `apps/api/src/errors.ts`; невідомі `/api` маршрути повертають `404 not_found`.

## Файли та функції

| Файл | Функції / відповідальність |
| --- | --- |
| `docs/requirements.md` | Крок 0: уточнені критерії §5.4/§5.5 для Practice Drill і SolveAttempt. |
| `docs/architecture/decisions.md` | Крок 0: запис рішення про контракт Story 3. |
| `apps/api/src/server.ts` | Збирає `repository` з Postgres-репозиторіїв і передає `readStarterPack()` у `createPostgresPatternsRepository()`; запускає БД і сервер. |
| `apps/api/src/app.ts` | `createApp()` встановлює JSON-парсер 10 KB, монтує `createDrillRouter()` і `createAttemptsRouter()`, додає 404 та `errorHandler`. |
| `apps/api/src/db/starterPack.ts` | `readStarterPack()`, `parseStarterPack()` — читання й нормалізація `data/seed.json`. |
| `apps/api/src/routes/drill.ts` | `createDrillRouter()`, `hasUnparsedBody()` — перевірка тіла та `POST /drill/top-up` → `201 { added }`. |
| `apps/api/src/routes/attempts.ts` | `createAttemptsRouter()` — `POST /attempts` → `201`/`200 { attempt }`, `404 pattern_not_found`. |
| `apps/api/src/validation.ts` | `isRecord()`, `validateNewAttempt()` та окремі `normalize*()` для полів `SolveAttempt`. |
| `apps/api/src/repositories/types.ts` | Типи `WordPattern`, `StarterPackWord`, `SolveAttempt`, `NewSolveAttempt`, `CreateAttemptResult` і контракт `Repository`. |
| `apps/api/src/repositories/patterns.ts` | `createPostgresPatternsRepository()`, `selectTopUpCandidates()`, `topUpDeck()`, `toWordPattern()` — транзакційний top-up. |
| `apps/api/src/repositories/attempts.ts` | `createPostgresAttemptsRepository()`, `findAttempt()`, `toSolveAttempt()` — ідемпотентний запис спроби, перевірка `int4`, мапінг `23503`/`22003`. |
| `apps/api/src/repositories/postgresErrors.ts` | `postgresErrorCode()` — читання SQLSTATE-коду з помилки Postgres. |
| `apps/api/src/errors.ts` | `AppError`, `errorHandler` — єдиний JSON-формат помилок і статуси `400`, `404`, `413`, `500`. |
| `apps/api/migrations/001_initial_schema.sql` | Таблиця `solve_attempts`, унікальний `attempt_id`, зовнішній ключ `pattern_id` із `ON DELETE CASCADE`. |
| `apps/api/src/test/fakeRepository.ts` | `createFakeRepository()` — in-memory реалізація для unit-тестів: top-up через `selectTopUpCandidates()`, ідемпотентність спроб, cascade. |
| `apps/api/src/routes/drill.test.ts` | Supertest-перевірки `POST /api/drill/top-up`: порядок, пропуск, ліміт, порожнє тіло, помилки. |
| `apps/api/src/routes/attempts.test.ts` | Supertest-перевірки `POST /api/attempts`: валідація, `201`/`200`, `404`, `413`, `500`, незмінність. |
| `apps/api/src/repositories/drill.db.test.ts` | Реальний Postgres: транзакційність, відкат, конкурентні top-up, повторне додавання видаленого слова. |
| `apps/api/src/repositories/attempts.db.test.ts` | Реальний Postgres: вставка, ідемпотентність, `int4`-межі (включно з `1e21`), конкурентність, cascade, збереження після перепідключення. |
| `apps/api/src/validation.test.ts` | Unit-перевірки `validateNewAttempt()` для всіх полів і меж. |
| `apps/api/src/test/fakeRepository.test.ts` | Перевірки fake-репозиторію: top-up, ідемпотентність, cascade, повторне додавання. |
