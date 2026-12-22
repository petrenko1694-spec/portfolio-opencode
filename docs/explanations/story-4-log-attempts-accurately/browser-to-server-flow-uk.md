# Story 4 — як логування спроб працює від кліку в браузері до PostgreSQL

Story 4 присвячена запису відповіді в Practice Drill як `SolveAttempt` без дублікатів і без втрати повторних спроб. Браузер уже знає відповідь і сам визначає правильність; сервер перевіряє payload, ідемпотентно зберігає його та повертає канонічний збережений рядок. Ендпоінт статистики та Stats (View) належать до Story 5 і не входять до цього потоку.

## Наскрізний шлях

```text
Гравець натискає Submit answer (або Enter)
  -> PracticeDrillPage.submitAnswer()
  -> normalizeAnswer() + calculateSolveTimeMs() + createAttemptInput()
  -> одразу показується Correct. / Incorrect. у браузері
  -> api.saveAttempt(payload) -> request<T>() -> fetch('/api/attempts')
  -> Express: JSON-парсер у createApp() (ліміт 10 KB)
  -> обробник createAttemptsRouter()
  -> validateNewAttempt() -> 400 invalid_request / invalid_attempt у разі помилки
  -> repository.createAttempt()
  -> PostgreSQL: транзакція + advisory lock для attemptId
  -> SELECT існуючої спроби АБО INSERT у solve_attempts
  -> COMMIT
  -> 201 { attempt } (нова) / 200 { attempt } (повтор) / 404 pattern_not_found
  -> PracticeDrillPage.sendAttempt() позначає питання підтвердженим
  -> Next для питань 1–4 або Drill Summary після питання 5
```

## 1. Вхід у Practice Drill

`apps/web/src/App.tsx` читає `location.hash` через `parseViewHash()` із `apps/web/src/lib/route.ts`. Hash `#practice` рендерить `<PracticeDrillPage />`.

Коли гравець натискає **Start Practice Drill**, `PracticeDrillPage` запускає `prepareDrill()`:

1. `fetchPatterns()` викликає `GET /api/patterns`, щоб завантажити збережену колоду.
2. Якщо в колоді менше п’яти слів, `topUpDrill()` викликає `POST /api/drill/top-up`, а сторінка повторно завантажує `GET /api/patterns`, щоб нові слова отримали справжні `patternId`.
3. `buildDrillSession(patterns, rng)` із `apps/web/src/lib/drill.ts` вибирає п’ять різних `WordPattern` і створює п’ять об’єктів `DrillQuestion` із полями `patternId`, `word`, `mode` (`"mask"` або `"anagram"`) і `prompt`.
4. Рендериться перше питання, і `useLayoutEffect` у `PracticeDrillPage.tsx` один раз запускає його таймер, зберігаючи `{ question, startedAt: now() }` у `timerRef`. `now` за замовчуванням дорівнює `performance.now()`, тому таймер монотонний, а час у прихованій вкладці все одно зараховується.

Стан підготовки локальний для виду й навмисно тимчасовий. Він відокремлений від потоку запису спроби Story 4, описаного нижче.

## 2. Натискання Submit answer у браузері

Поле відповіді та кнопка **Submit answer** містяться у `<form onSubmit={submitAnswer}>`, тому клік по кнопці й натискання Enter проходять однаковим шляхом.

У `apps/web/src/views/PracticeDrillPage.tsx` функція `submitAnswer(event)` робить таке:

1. Запобігає стандартній навігації форми та достроково виходить, якщо сторінка зараз не показує питання, якщо поточне питання вже має надіслану відповідь або якщо `submissionLockRef` уже заблокував це питання.
2. Викликає `normalizeAnswer(answer)` із `apps/web/src/lib/drill.ts`. Ця функція прибирає всі пробільні символи `\s` і переводить результат у верхній регістр. Якщо нічого не залишилося, вона встановлює `answerError`; сторінка показує `Enter an answer.` із `role="alert"`, не надсилає запит, продовжує таймер і дозволяє надіслати відповідь ще раз.
3. Для правильної відповіді читає час початку з `timerRef` і викликає `calculateSolveTimeMs(startedAt, now())`. Функція округлює минулий монотонний час і затискає його до `0`–`600000` мілісекунд.
4. Запитує в браузера UUID через `crypto.randomUUID()`. Він стає ключем ідемпотентності `attemptId` для цієї відповіді.
5. Викликає `createAttemptInput(currentQuestion, attemptId, answer, solveTimeMs)` із `lib/drill.ts`. Отриманий payload має вигляд:

   ```json
   {
     "attemptId": "c8e5...",
     "patternId": 12,
     "solved": true,
     "solveTimeMs": 1840,
     "mode": "mask",
     "prompt": "S _ A _ E"
   }
   ```

   `solved` обчислюється на клієнті порівнянням нормалізованої відповіді зі словом у верхньому регістрі. Сервер довіряє цьому булеву значенню, як визначено контрактом. `mode` і `prompt` копіюються з показаного питання; `prompt` зберігається без змін.

6. Зберігає цей повний payload у стані компонента та в `submissionLockRef` і переводить фазу надсилання питання в `saving`. Від цього моменту перша валідна відповідь зафіксована:
   - `Correct.` або `Incorrect. The word is <WORD>.` одразу рендериться як `StatusMessage` із `role="status"` ще до надходження відповіді мережі;
   - поле відповіді та кнопка **Submit answer** стають недоступними;
   - таймер більше не змінює збережене значення `solveTimeMs`;
   - порожні надсилання й повторні спроби збереження не можуть створити новий `attemptId` або payload.

7. Викликає `void sendAttempt(currentQuestion, payload)`. Запит виконується асинхронно й не блокує миттєвий показ відгуку.

## 3. Надсилання запиту з фронтенду

`sendAttempt(question, payload)` у `PracticeDrillPage.tsx` викликає `saveAttempt(payload)` із `apps/web/src/api.ts`, яка використовує спільний хелпер `request<T>()`:

- URL: `/api/attempts`;
- метод: `POST`;
- заголовки: `Content-Type: application/json`;
- тіло: `JSON.stringify(payload)`;
- очікувана успішна обгортка: `{ attempt: SolveAttempt }`.

У розробці Vite проксіює `/api/*` на Express на порту 3001; у production Express віддає і зібраний фронтенд, і `/api` з одного origin, тому відносний URL працює в обох випадках.

`saveAttempt()` навмисно не отримує `AbortSignal`. Спроба, яку вже надіслано, має право завершитися, навіть якщо гравець залишає Drill, бо сервер міг уже її зберегти. Компонент відстежує `aliveRef`; якщо сторінка вже розмонтована, пізня відповідь ігнорується, а не оновлює неіснуючий UI.

`request<T>()` розбирає `response.json()`. Для не-2xx відповіді `request()` читає задокументовану форму `{ error: { code, message } }` і кидає `ApiError` зі `status`, `code` та `message`. Обидва статуси `200` і `201` клієнт вважає успішним збереженням.

## 4. Обробка результату збереження та повторних спроб

Повертаючись до `PracticeDrillPage.tsx`, `sendAttempt()` обробляє два результати:

- **Успіх (`200` або `201`):** для питань 1–4 фаза надсилання стає `confirmed`, і з’являється **Next**. Клік по **Next** викликає `goToNextQuestion()`, яка просуває індекс, очищає відповідь і блокування надсилання, а ефект фокуса переводить фокус на поле відповіді наступного питання. Для п’ятого питання сторінка одразу замінює питання на Drill Summary `You got N of 5 correct.` (рендериться з `role="status"`) із кнопками **Practice again** та **Back to Deck**; шостого питання або **Next** не рендериться.
- **Помилка, відмінна від `404 pattern_not_found`:** фаза стає `error`, сторінка показує `Could not save this attempt.` як `role="alert"` із кнопкою **Retry**, а **Next** залишається недоступною. `retryAttempt()` викликає `sendAttempt(currentQuestion, state.submission.payload)` з точним тим самим зафіксованим payload, включно з тим самим `attemptId`, `solveTimeMs`, `mode` та `prompt`. Вона не перезапускає таймер і не генерує новий UUID.
- **`404 pattern_not_found`:** фаза стає `deleted`, а сторінка показує `This word was deleted.` як `role="alert"` без Retry та Next. Питання не зараховується й не зберігається, а гравець все ще може натиснути **Leave drill**.

Якщо гравець натискає **Leave drill** або **Back to Deck**, hash змінюється на `#deck`, а Practice (View) розмонтовується. Підтверджені спроби залишаються в PostgreSQL, відповіді на питання без підтвердження не надсилаються, а слова, додані через top-up, залишаються в колоді. Перезавантаження посеред Drill втрачає тимчасовий Drill Session, але зберігає вже записані спроби.

Саме тому `attemptId` важливий для повторних спроб: якщо запит успішно виконався на сервері, а відповідь загубилася, повторне надсилання того самого зафіксованого payload повертає наявну спробу зі статусом `200` замість вставлення дубліката.

## 5. Express приймає та перевіряє запит

У production `apps/api/src/server.ts` створює один репозиторій, об’єднуючи Postgres-репозиторії шаблонів, спроб і статистики (репозиторій статистики додано в Story 5, і він не бере участі в цьому потоці):

```ts
const repository: Repository = {
  ...createPostgresPatternsRepository(getPool, readStarterPack()),
  ...createPostgresAttemptsRepository(getPool),
  ...createPostgresStatsRepository(getPool),
};
export const app = createApp({ repository, dictionaryWords: readDictionaryWords() });
```

`apps/api/src/app.ts` створює Express-застосунок через `createApp()`:

1. `express.json({ limit: '10kb', verify })` розбирає JSON-тіла запитів. Тіло понад 10 KB викликає помилку body-parser `entity.too.large`, яку `errorHandler()` перетворює на `413 payload_too_large`. Некоректний JSON перетворюється на `400 invalid_request`.
2. Хук `verify` запам’ятовує запити з порожнім JSON-тілом у `WeakSet`. Невеликий middleware потім відхиляє порожні тіла на маршрутах, які вимагають об’єкт (`POST /api/patterns` і `POST /api/attempts`), зі статусом `400 invalid_request`. Відсутнє тіло або не-JSON `Content-Type` також доходять до валідації як не-об’єкт і повертають `400 invalid_request`. Літерал `{}` все ще є об’єктом і проходить до перевірки полів.
3. `app.use('/api', createAttemptsRouter(repository))` монтує маршрут спроб.
4. Невідомі маршрути `/api` повертають `404 not_found`, а останній `errorHandler` в Express перетворює кинуті помилки на задокументовану JSON-обгортку помилки.

`apps/api/src/routes/attempts.ts` визначає `createAttemptsRouter(repository)`. Його обробник `POST /attempts` спершу викликає `validateNewAttempt(request.body)` із `apps/api/src/validation.ts`:

- `isRecord()` відхиляє масиви, примітиви, `null` і відсутні тіла як `400 invalid_request`.
- Для об’єкта поля перевіряються в фіксованому порядку `attemptId` → `patternId` → `solved` → `solveTimeMs` → `mode` → `prompt`. Перше поле, що не пройшло перевірку, повертає `400 invalid_attempt` (`normalizeAttemptId`, `normalizeAttemptPatternId`, `normalizeSolved`, `normalizeSolveTimeMs`, `normalizeDrillMode`, `normalizePrompt`).
- `attemptId` — рядок довжиною 1–64 символи, що відповідає `^[A-Za-z0-9-]+$`.
- `patternId` — додатне ціле число в JSON.
- `solved` має бути булевим значенням і зберігається як надіслано.
- `solveTimeMs` — ціле число від `0` до `600000`.
- `mode` — рівно `mask` або `anagram`.
- `prompt` — рядок, що не складається лише з пробільних символів, довжиною до 60 символів; зберігається без змін.
- Невідомі поля тіла, а також надані клієнтом `id` або `createdAt` ігноруються; сервер генерує обидва.

Якщо валідація успішна, обробник викликає `await repository.createAttempt(input.value)`. Він мапить результат репозиторію так:

| Результат репозиторію | Відповідь маршруту |
| --- | --- |
| `{ attempt, created: true }` | `201 { attempt }` |
| `{ attempt, created: false }` | `200 { attempt }` — наявна спроба для цього `attemptId` |
| `null` | `404 pattern_not_found` |
| кинутий `AppError` або неочікувана помилка | `errorHandler()` → `400`, `413`, `500` або інший задокументований код |

Валідація завжди відбувається до виклику репозиторію. Це означає, що запит із наявним `attemptId`, але невалідним полем усе одно завершується помилкою `400 invalid_attempt` або `400 invalid_request`; наявна спроба не повертається.

## 6. Збереження в PostgreSQL та ідемпотентність

`apps/api/src/repositories/attempts.ts` реалізує `createPostgresAttemptsRepository(getPool)`. Його `createAttempt(input)` використовує одного клієнта з пулу й одну транзакцію:

```text
BEGIN
  SELECT pg_advisory_xact_lock(hashtextextended($1, 0))
    -- $1 = 'solve-attempt:' || input.attemptId
  findAttempt(attemptId):
    if row exists -> COMMIT, return { attempt, created: false }
  if patternId > 2147483647 -> COMMIT, return null
  INSERT INTO solve_attempts (...)
    ON CONFLICT (attempt_id) DO NOTHING
    RETURNING ...
  if inserted -> COMMIT, return { attempt, created: true }
  otherwise SELECT existing attempt:
    if found -> COMMIT, return { attempt, created: false }
    else throw unexpected error
COMMIT
```

Важливі деталі:

- **Серіалізація за `attemptId`.** `pg_advisory_xact_lock` серіалізує пошук, перевірку діапазону й вставлення для одного `attemptId` без додаткової таблиці блокувань. Блокування автоматично знімається в кінці транзакції. Це також покриває запити, чий додатний `patternId` завеликий, щоб дійти до звичайного шляху конфлікту вставлення в PostgreSQL.
- **Швидке повернення для наявного ключа.** Валідний повтор знаходиться через `findAttempt()` і повертається як `200` без повторного пошуку переданого `patternId`. Інші валідні поля можуть відрізнятися; збережена спроба повертається без змін.
- **Діапазон і відсутній шаблон.** Для нового `attemptId` додатний `patternId` більший за PostgreSQL `int4` (`2147483647`) не може існувати, тому репозиторій фіксує транзакцію й повертає `null`. Маршрут перетворює це на `404 pattern_not_found`. Невідомий або щойно видалений шаблон ловиться за помилкою зовнішнього ключа PostgreSQL `23503` і також стає `null`. Обидва випадки не створюють рядок. `catch` також мапить PostgreSQL `22003` як захисний шлях для помилок числового діапазону.
- **Безпека конфліктів.** `ON CONFLICT (attempt_id) DO NOTHING RETURNING ...` не дає створити другий рядок, навіть якщо інший записувач не бере advisory lock. Якщо вставлення не повертає рядка, `findAttempt()` завантажує переможця й повертає `{ created: false }`.
- **Відкат і очищення.** Будь-яка неочікувана помилка відкочує транзакцію, якщо вона ще відкрита, передає помилку далі до `errorHandler()` і звільняє клієнта у `finally`. Неочікувані збої стають `500 internal_error` і не створюють спроби.
- **Мапінг колонок.** `toSolveAttempt(row)` перетворює колонки бази з `snake_case` на `camelCase` і конвертує `created_at` у UTC ISO 8601 через `row.created_at.toISOString()`. Сервер надає `id` і `createdAt`; клієнт не може їх встановити.

Схема в `apps/api/migrations/001_initial_schema.sql` це підтримує:

```sql
CREATE TABLE solve_attempts (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  attempt_id text NOT NULL UNIQUE,
  pattern_id integer NOT NULL REFERENCES word_patterns (id) ON DELETE CASCADE,
  solved boolean NOT NULL,
  solve_time_ms integer NOT NULL,
  mode text NOT NULL,
  prompt text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX solve_attempts_pattern_id_idx ON solve_attempts (pattern_id);
```

Унікальне обмеження `attempt_id` забезпечує ідемпотентність, зовнішній ключ `pattern_id` гарантує, що спроба вказує на збережений `WordPattern`, а `ON DELETE CASCADE` видаляє спроби слова, коли слово видаляють із Deck (View). Спроби незмінні: для них немає ендпоінта оновлення чи видалення, тому `PATCH` або `DELETE` на маршрутах спроб потрапляють до загального `404 not_found` API.

## 7. Повернення відповіді до браузера

Маршрут надсилає `{ attempt }` як JSON. `request<T>()` повертає його до `saveAttempt()`, а потім до `sendAttempt()`, яка оновлює локальну фазу надсилання. Повернений серверний рядок не рендериться як список; браузеру потрібно лише знати, що збереження успішне, щоб увімкнути **Next** або показати підсумок. Сервер є джерелом істини для `id` і `createdAt`; клієнт зберігає зафіксований payload для можливої повторної спроби.

## 8. Тести та зміцнення перевірками навколо цього потоку

- `apps/api/src/validation.test.ts` перевіряє правила полів і коди помилок `validateNewAttempt()` без залежності від текстів повідомлень.
- `apps/api/src/routes/attempts.test.ts` використовує Supertest із `createApp()` і fake-репозиторієм для перевірки відповідей `201`/`200`, порядку валідації, порожніх і не-об’єктних тіл, `413`, діапазону, видалених шаблонів, довіри до `solved`, ігнорування полів і невідомих маршрутів.
- `apps/api/src/test/fakeRepository.ts` відтворює контракт спроб у пам’яті, включно з порядком пошуку та явним правилом `patternId > 2147483647`; `apps/api/src/test/fakeRepository.test.ts` перевіряє ці межі.
- `apps/api/src/repositories/attempts.db.test.ts` працює з реальним PostgreSQL під `npm run test:db`: серверні ID й UTC-мітки часу, повторний `attemptId`, невідомий/позамежний `patternId`, одночасні запити з однаковим ключем, каскадне видалення, відкат при помилці та збереження після повторного відкриття пулу.
- `apps/web/src/views/PracticeDrillPage.test.tsx` мокує `fetch` і перевіряє таймер і зафіксований payload, миттєвий відгук, валідацію порожньої відповіді, повторні спроби з тим самим payload, захист від подвійного надсилання, обробку видаленого слова, підсумок після п’ятого питання та payload для анаграми.
- `e2e/practice.spec.ts` веде справжній браузер через Vite й Express до тестової бази, надсилає п’ять відповідей, перевіряє обгортку `POST /api/attempts`, повторює дубльований `attemptId` через HTTP і отримує `200`, перевіряє підсумок, перезапускає Drill і відновлює колоду.

## Файли та функції

| Файл | Відповідальність / функції |
| --- | --- |
| `apps/web/src/App.tsx` | Читає активний hash-вид (`parseViewHash` із `lib/route.ts`) і рендерить `PracticeDrillPage` для `#practice`. |
| `apps/web/src/views/PracticeDrillPage.tsx` | `prepareDrill()`, `submitAnswer()`, `sendAttempt()`, `retryAttempt()`, `goToNextQuestion()`, refs таймера/надсилання й локальний стан Drill. |
| `apps/web/src/lib/drill.ts` | `buildDrillSession()`, `createMaskPrompt()`, `createAnagramPrompt()`, `normalizeAnswer()`, `calculateSolveTimeMs()`, `createAttemptInput()`. |
| `apps/web/src/api.ts` | `saveAttempt()`, спільний `request<T>()`, `ApiError`, `AttemptInput`, `SolveAttempt`, `SaveAttemptResponse` та інші типи ендпоінтів. |
| `apps/web/src/components/StatusMessage.tsx` | Рендерить відгук із `role="status"` / `role="alert"` і необов’язкову кнопку **Retry**. |
| `apps/api/src/server.ts` | Збирає production-`Repository` з Postgres-репозиторіїв (шаблонів, спроб, статистики) і передає його разом із `dictionaryWords` у `createApp()`; `startServer()` запускає Express. |
| `apps/api/src/app.ts` | `createApp()`: JSON-парсер із лімітом 10 KB, захист від порожнього тіла, монтування маршрутів, `/api` 404 і фінальний `errorHandler`. |
| `apps/api/src/routes/attempts.ts` | `createAttemptsRouter()` — обробник `POST /api/attempts`; викликає `validateNewAttempt()` і мапить результати репозиторію на `201`, `200`, `404`. |
| `apps/api/src/validation.ts` | `validateNewAttempt()` і нормалізатори полів `attemptId`, `patternId`, `solved`, `solveTimeMs`, `mode`, `prompt`. |
| `apps/api/src/errors.ts` | `AppError` і `errorHandler()`, що маплять помилки валідації, body-parser та неочікувані помилки на `{ error: { code, message } }`. |
| `apps/api/src/repositories/types.ts` | `Repository`, `AttemptsRepository`, `NewSolveAttempt`, `SolveAttempt`, `CreateAttemptResult`. |
| `apps/api/src/repositories/attempts.ts` | `createPostgresAttemptsRepository()`, `findAttempt()`, `toSolveAttempt()`: транзакція, advisory lock, перевірка діапазону, вставлення, пошук при конфлікті й відкат. |
| `apps/api/migrations/001_initial_schema.sql` | Таблиця `solve_attempts`, унікальний `attempt_id`, зовнішній ключ на `word_patterns` із каскадним видаленням та індекс `pattern_id`. |
| `apps/api/src/test/fakeRepository.ts` | In-memory `createFakeRepository()` для тестів маршрутів; відтворює унікальність спроб, порядок пошуку й межу `int4`. |
| `apps/api/src/repositories/attempts.db.test.ts` | Тести з реальним PostgreSQL для збереження, конкурентності, ідемпотентності, каскаду й діапазонів. |
| `apps/web/src/views/PracticeDrillPage.test.tsx` | Фронтенд unit-тести для відповідей, таймерів, повторних спроб, помилок, підсумку й payload. |
| `e2e/practice.spec.ts` | Повний E2E-потік від браузера до бази, повтор дубліката й відновлення колоди. |
