# Story 3, кроки 5–7: від відповіді в браузері до `SolveAttempt` у PostgreSQL

Це пояснення описує поточну реалізацію кроків 5–7: відповідь на Drill Prompt, вимірювання часу, збереження `SolveAttempt`, підсумок Drill Session, браузерні тести й оновлення документації.

> Документи `steps-0-2-backend-flow-uk.md` і `steps-3-4-browser-to-server-flow-uk.md` описували проміжні етапи до завершення Practice UI. Тут наведено актуальний шлях із реалізованими відповіддю, повторною спробою збереження та підсумком.

## Коротка схема

```text
Натискання Submit answer або Enter
  -> PracticeDrillPage.submitAnswer()
  -> normalizeAnswer() + performance.now() + createAttemptInput()
  -> миттєвий локальний Correct./Incorrect.
  -> api.saveAttempt(payload)
  -> POST /api/attempts (JSON)
  -> createAttemptsRouter() у Express
  -> validateNewAttempt()
  -> repository.createAttempt()
  -> Postgres: транзакція + advisory lock за attemptId
  -> SELECT наявної спроби або INSERT у solve_attempts
  -> COMMIT
  -> 201 { attempt } або 200 { attempt }
  -> підтвердження в UI, Next або підсумок
```

Підготовка сесії передує цьому шляху: `GET /api/patterns`, за потреби `POST /api/drill/top-up`, після нього повторний `GET /api/patterns`. Її детальніше описано у файлі `steps-3-4-browser-to-server-flow-uk.md`.

## 1. Від кнопки до питання

`apps/web/src/App.tsx` відображає `<PracticeDrillPage />`, коли hash дорівнює `#practice`. Перехід через посилання навігації змінює hash і не завантажує окрему HTML-сторінку з сервера.

На стартовому екрані кнопка **Start Practice Drill** запускає `prepareDrill()` у `apps/web/src/views/PracticeDrillPage.tsx`. Та сама функція використовується кнопками **Retry** після помилки підготовки й **Practice again** після підсумку:

1. `fetchPatterns(signal)` у `apps/web/src/api.ts` робить `GET /api/patterns`.
2. Якщо в колоді менше п’яти слів, `topUpDrill(signal)` робить `POST /api/drill/top-up`; потім клієнт знову викликає `fetchPatterns(signal)`, щоб отримати актуальні `patternId`.
3. `buildDrillSession(patterns, rng)` у `apps/web/src/lib/drill.ts` випадково обирає п’ять різних `WordPattern` і створює для кожного `DrillQuestion` із `patternId`, `word`, `mode` та `prompt`.
4. Компонент показує перше питання. `useLayoutEffect` один раз фіксує початок таймера для цього об’єкта-питання; інший ефект фокусує поле `Your answer`.

Підготовка має локальний захист від повторного старту й застарілих відповідей. Її `AbortController` використовується для завантаження колоди й top-up. Запит відповіді нижче навмисно не скасовується при виході з екрана.

## 2. Відповідь і незмінний payload

Поле відповіді міститься у формі з `onSubmit={submitAnswer}`. Тому **Submit answer** і клавіша Enter проходять тим самим шляхом.

У `submitAnswer()`:

1. `normalizeAnswer(answer)` прибирає всі символи `\s` і переводить текст у верхній регістр. Якщо результат порожній, показується `Enter an answer.` з `role="alert"`; таймер не зупиняється і HTTP-запит не створюється.
2. Для першої непорожньої відповіді обчислюється тривалість через `calculateSolveTimeMs(startedAt, now())`. `now()` за замовчуванням читає `performance.now()`. Helper округлює значення й обмежує його діапазоном 0–600000 мс.
3. `crypto.randomUUID()` створює новий `attemptId`.
4. `createAttemptInput(question, attemptId, answer, solveTimeMs)` збирає повний payload:

   ```json
   {
     "attemptId": "...",
     "patternId": 12,
     "solved": true,
     "solveTimeMs": 1840,
     "mode": "mask",
     "prompt": "S _ A _ E"
   }
   ```

   Поле `solved` визначає клієнт: пробіли й інші whitespace ігноруються під час порівняння відповіді зі словом. Сервер довіряє цьому значенню.

Payload зберігається в локальному стані питання до підтвердження. До очікування відповіді сервера UI негайно показує `Correct.` або `Incorrect. The word is <WORD>.` з `role="status"`; поле й Submit стають disabled. Ref `submissionLockRef` додатково не дає відправити повторний payload для цього питання.

## 3. Як клієнт відправляє запит

`sendAttempt(question, payload)` викликає `saveAttempt(payload)` з `apps/web/src/api.ts`. API-клієнт використовує спільний `request<T>()`:

- URL: `POST /api/attempts`;
- заголовок `Content-Type: application/json`;
- тіло: `JSON.stringify(payload)`.

`saveAttempt()` не отримує `AbortSignal`: навіть якщо Player перейде до Deck, вже відправлений запит може завершитися і зберегтися. Після unmount `aliveRef` лише не дозволяє його пізній відповіді змінити вже закритий UI. Це відокремлює життєвий цикл запиту від життєвого циклу Practice екрана.

У разі звичайної помилки UI показує `Could not save this attempt.` з кнопкою **Retry**. `retryAttempt()` повторно передає той самий збережений payload — з тим самим `attemptId`, часом, відповіддю, режимом і prompt. Новий UUID і новий таймер для retry не створюються.

Якщо API повертає `404 pattern_not_found`, компонент переходить у стан `deleted`, показує `This word was deleted.`, не пропонує Retry або Next і залишає доступним **Leave drill**.

## 4. Як Express перевіряє запит

У production `apps/api/src/server.ts` поєднує `createPostgresPatternsRepository(...)` та `createPostgresAttemptsRepository(getPool)` в один `repository`, після чого передає його до `createApp(...)`.

`apps/api/src/app.ts`:

1. встановлює `express.json({ limit: '10kb' })`;
2. монтує `createAttemptsRouter(repository)` під `/api`;
3. підключає загальний `errorHandler` для JSON-помилок.

Обробник `POST /api/attempts` у `apps/api/src/routes/attempts.ts` спершу викликає `validateNewAttempt(request.body)` з `apps/api/src/validation.ts`. Порядок валідації: `attemptId` → `patternId` → `solved` → `solveTimeMs` → `mode` → `prompt`. Невалідний body або поле не доходить до repository. Успішний результат мапиться на:

- `201 { attempt }`, якщо створено новий рядок;
- `200 { attempt }`, якщо це повторний `attemptId`;
- `404 pattern_not_found`, якщо для нового `attemptId` цільовий `WordPattern` не існує.

## 5. Ідемпотентність і запис у PostgreSQL

Реалізація `createAttempt()` міститься у `apps/api/src/repositories/attempts.ts`. Вона бере окремий `PoolClient` і в одній транзакції виконує такі кроки:

```text
BEGIN
  transaction advisory lock за "solve-attempt:<attemptId>"
  SELECT існуючий SolveAttempt за attempt_id
  якщо знайдений: COMMIT, повернути його як повторний
  перевірити межу PostgreSQL int4
  INSERT ... ON CONFLICT (attempt_id) DO NOTHING RETURNING ...
COMMIT
```

Advisory lock береться через `pg_advisory_xact_lock(hashtextextended(...))` і автоматично звільняється наприкінці транзакції. Він серіалізує lookup, перевірку межі `patternId` і вставку для одного `attemptId`. Це важливо для позитивного `patternId` за межами `int4`: такий запит не може дійти до унікального insert-conflict механізму, але має побачити спробу, яку одночасно вставив інший запит із тим самим ключем.

Якщо `attemptId` ще не збережений:

- `patternId` понад `2147483647` не може посилатися на рядок таблиці, тому метод повертає `null` після перевірки наявної спроби;
- успішний `INSERT` повертає новий рядок і `created: true`;
- `ON CONFLICT (attempt_id) DO NOTHING` лишається додатковим захистом від запису, який не використовує advisory lock; при конфлікті repository читає вже наявний рядок;
- помилки PostgreSQL `23503` та `22003` перетворюються на результат «pattern не знайдено»; інші помилки відкочують транзакцію і йдуть до `errorHandler` як `500 internal_error`.

`toSolveAttempt(row)` перетворює назви колонок `snake_case` на API-поля `camelCase`, а `created_at` — на UTC ISO 8601 через `toISOString()`. Таблиця `solve_attempts` зберігає `attempt_id`, `pattern_id`, `solved`, `solve_time_ms`, `mode`, `prompt` і `created_at`; `id` генерується базою. Зовнішній ключ на `word_patterns` забезпечує, що не можна записати спробу для відсутнього слова.

Відповідь повертається через `createAttemptsRouter()`, а браузер отримує її в `sendAttempt()`. Лише після успішної відповіді питання стає `confirmed` і з’являється **Next**. Після підтвердження п’ятого питання React замінює його на підсумок `You got N of 5 correct.`; сам підсумок і Drill Session у базу не записуються.

## 6. Вихід, перехід до Deck і повторне проходження

**Leave drill** та **Back to Deck** — посилання на `#deck`; hash navigation в `App.tsx` показує Deck і демонтує Practice view. Це скидає локальні unanswered questions і таймери. Уже підтверджені `SolveAttempt`s та слова, додані top-up, залишаються у PostgreSQL.

**Practice again** з підсумку запускає той самий `prepareDrill()` і починає з нового `GET /api/patterns`. Якщо в Deck уже щонайменше п’ять слів, top-up не викликається. Перезавантаження сторінки посеред Drill також втрачає тимчасову сесію; раніше збережені спроби залишаються в базі.

## 7. Крок 6: браузерна перевірка повного шляху

`e2e/practice.spec.ts` перевіряє інтеграцію браузер → Vite → Express → PostgreSQL:

- сценарій короткої колоди очищає Deck, запускає Practice, перевіряє послідовність `GET → POST top-up → GET`, перезавантажує сторінку та перевіряє, що сесія зникла, а додані слова залишилися;
- повний сценарій встановлює п’ять слів різної довжини, починає Drill без top-up, відповідає на п’ять питань, перевіряє запити `POST /api/attempts`, summary, **Practice again** і переходи до Deck;
- кожен деструктивний сценарій зберігає початкові слова й відновлює їх у `finally`, щоб не ламати наступні серіалізовані e2e-тести.

`npm run test:e2e` спершу виконує `npm run db:reset` для окремої тестової бази. Тестова база не повинна бути базою розробки.

## 8. Крок 7: документація й файли

Поточну архітектуру та рішення синхронізовано в:

- `docs/architecture/README.md` — загальний стан реалізації;
- `docs/architecture/backend.md` — API, repository та PostgreSQL правила;
- `docs/architecture/data-model.md` — `SolveAttempt`, ключ і зв’язок із `WordPattern`;
- `docs/architecture/frontend.md` — локальний стан, таймер, retry та доступність;
- `docs/architecture/decisions.md` — рішення для Practice Drill, E2E та серіалізації спроб.

## Основні файли та функції

| Файл | Функції / відповідальність |
| --- | --- |
| `apps/web/src/App.tsx` | Hash-навігація; показує `PracticeDrillPage` для `#practice`, Deck — для `#deck`. |
| `apps/web/src/views/PracticeDrillPage.tsx` | `prepareDrill()`, `submitAnswer()`, `sendAttempt()`, `retryAttempt()`, `goToNextQuestion()`; стани Drill Session, фокус, таймер, feedback і summary. |
| `apps/web/src/lib/drill.ts` | `buildDrillSession()`, `createMaskPrompt()`, `createAnagramPrompt()`, `normalizeAnswer()`, `calculateSolveTimeMs()`, `createAttemptInput()`. |
| `apps/web/src/api.ts` | `fetchPatterns()`, `topUpDrill()`, `saveAttempt()`, спільний `request<T>()`, типи `AttemptInput`/`SolveAttempt`, `ApiError`. |
| `apps/api/src/server.ts` | Складає production `repository` з Postgres реалізацій і передає його в `createApp()`. |
| `apps/api/src/app.ts` | JSON parser 10 KB; монтує drill та attempts роутери й `errorHandler`. |
| `apps/api/src/routes/drill.ts` | `createDrillRouter()` обробляє `POST /api/drill/top-up`. |
| `apps/api/src/repositories/patterns.ts` | `topUpDeck()` у транзакції читає колоду й додає Starter Pack слова. |
| `apps/api/src/routes/attempts.ts` | `createAttemptsRouter()` викликає `validateNewAttempt()` і повертає `201`/`200` або помилку. |
| `apps/api/src/repositories/attempts.ts` | `createPostgresAttemptsRepository()`, `findAttempt()`, `toSolveAttempt()`; транзакція, advisory lock та запис у `solve_attempts`. |
| `apps/api/src/validation.ts` | `validateNewAttempt()` та перевірки полів SolveAttempt перед доступом до БД. |
| `apps/api/src/errors.ts` | `AppError` та `errorHandler` перетворюють помилки на контрактні JSON-відповіді. |
| `e2e/practice.spec.ts` | Реальний браузерний шлях top-up, відповідей, summary, перезапуску й навігації. |
| `apps/api/src/repositories/attempts.db.test.ts` | Реальна PostgreSQL перевірка, зокрема конкурентної спроби з out-of-`int4` `patternId`. |
