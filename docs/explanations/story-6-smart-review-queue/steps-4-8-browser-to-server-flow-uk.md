# Story 6, кроки 4–8: від кліку в браузері до даних на сервері

Цей документ продовжує `steps-1-2-backend-flow-uk.md` і пояснює клієнтську частину Story 6 «Smart Review Queue» та її повний шлях до PostgreSQL:

- **Крок 4** — типи, API-клієнт і чисті helper-функції для Due Queue.
- **Крок 5** — значок **Due Today** у шапці (`App.tsx`).
- **Крок 6** — режими **Due Queue / Free Practice**, завантаження режиму за замовчуванням і підготовка Drill Session (`PracticeDrillPage.tsx`).
- **Крок 7** — надсилання відповіді, атомарне оновлення розкладу, оновлення значка після підтвердженої спроби, **Practice again** та обробка помилок.
- **Крок 8** — тести (React Testing Library, Supertest, real-Postgres, Playwright) і документація.

Серверні деталі з кроків 1–2 (міграція `002_review_schedule.sql`, оновлення розкладу в транзакції, `GET /api/drill/due`) тут показані лише настільки, наскільки це потрібно, щоб простежити повний ланцюжок від кліку до рядків у базі.

## Коротка схема

```text
Клік або подія в браузері
  (навігація hash, перемикач режиму, Start Practice Drill, Submit answer, Retry, Practice again)
  -> обробник або useEffect у App.tsx / PracticeDrillPage.tsx
  -> функція API-клієнта в apps/web/src/api.ts
       fetchDueQueue / fetchPatterns / topUpDrill / saveAttempt
  -> request<T>() -> fetch('/api/...')
       у розробці: Vite proxy -> Express (localhost:3001)
       у production: той самий origin Express
  -> apps/api/src/app.ts: JSON-парсер (10 KB), middleware методів, роутери
  -> routes/drill.ts або routes/attempts.ts
  -> repository.getDueQueue() / topUpDeck() / createAttempt()
  -> SQL у PostgreSQL (word_patterns, solve_attempts)
  -> JSON-відповідь -> оновлення React-стану -> UI або повторний GET /api/drill/due
```

---

## Крок 4. Типи, API-клієнт і чисті helper-функції

### `apps/web/src/api.ts`

У типи фронтенду додано поля розкладу, які повертає кожен `WordPattern`:

```ts
export interface WordPattern {
  id: number;
  word: string;
  length: number;
  clueNote: string | null;
  tag: string | null;
  createdAt: string;
  boxLevel: number;
  nextReviewAt: string;
}
```

Також з'явилися:

- `DueQueueResponse` — `{ patterns: WordPattern[]; dueCount: number }`;
- `fetchDueQueue(signal?: AbortSignal)` — виконує `GET /api/drill/due` через спільний `request<DueQueueResponse>()`.

Усі запити проходять через `request<T>()`, який:

1. викликає `fetch(url, init)`;
2. для статусу не `204` читає JSON;
3. для `!response.ok` перетворює `{ error: { code, message } }` у `ApiError` зі `status`, `code` і `message`;
4. для успішної відповіді повертає розібране тіло як `T`.

Для `saveAttempt()` важливо, що і `200`, і `201` мають `response.ok === true`: клієнт однаково вважає спробу підтвердженою, а сервер вирішує, чи це нова спроба (`201`), чи повторний `attemptId` (`200`).

### `apps/web/src/lib/drill.ts`

Тут додано `buildDueQueueSession(duePatterns, savedPatterns, rng)` і спільну `buildQuestions(patterns, rng)`:

- due-слова йдуть першими в тому порядку, який повернув API;
- дублікати відсіюються за `id` і за нормалізованим словом у верхньому регістрі;
- береться щонайбільше 5 due-слів;
- решта слотів заповнюється випадковими словами з `savedPatterns`, яких ще немає серед вибраних;
- якщо різних слів не вистачає до п'яти, функція повертає `[]`;
- `buildQuestions()` для кожного слова через `createQuestion()` вибирає Drill Mode (`mask` або `anagram`) і будує Drill Prompt (`createMaskPrompt()` / `createAnagramPrompt()`).

`buildDrillSession()` для **Free Practice** залишається окремим шляхом: перемішує всю колоду, бере перші п'ять різних слів і будує для них питання.

Інші чисті функції, задіяні під час відповіді:

- `normalizeAnswer()` — прибирає всі пробільні символи й переводить у верхній регістр;
- `calculateSolveTimeMs()` — округлює різницю монотонного часу й обмежує її діапазоном `0..600000`;
- `createAttemptInput()` — формує payload спроби та обчислює `solved` порівнянням нормалізованої відповіді зі словом.

---

## Крок 5. Значок **Due Today** у шапці

### Стан і `refreshDueCount()` в `apps/web/src/App.tsx`

`App` зберігає:

- `dueCount: number | null` — початково `null`, тобто число не показується;
- `mountedRef` — чи компонент ще змонтований;
- `dueRequestIdRef` — номер останнього запиту;
- `dueAbortRef` — контролер останнього запиту.

Функція `refreshDueCount()`:

1. нічого не робить, якщо компонент уже розмонтований;
2. скасовує попередній `AbortController` і створює новий;
3. збільшує `dueRequestIdRef.current`, щоб відрізнити актуальну відповідь від пізньої;
4. виставляє `setDueCount(null)` — під час оновлення число приховане;
5. викликає `fetchDueQueue(controller.signal)`;
6. якщо відповідь не скасована й `requestId` збігається, виставляє `setDueCount(response.dueCount)`;
7. у разі помилки з тими самими перевірками залишає `dueCount = null` — помилка не показується, а наступний тригер спробує ще раз.

Число в шапці рендериться лише коли `dueCount !== null`:

```tsx
{dueCount !== null && <span>{`Due Today: ${dueCount}`}</span>}
```

Тому `Due Today: 0` з'являється тільки після успішної відповіді з `dueCount: 0`, а до першої відповіді, під час оновлення чи після помилки значка немає.

### Коли шапка оновлює лічильник

`useEffect` в `App`:

- ставить `mountedRef.current = true`;
- підписується на `hashchange`: обробник викликає `parseViewHash(window.location.hash)`, оновлює `activeView` і `refreshDueCount()`;
- одразу викликає `refreshDueCount()` після монтування;
- у cleanup знімає слухача, скасовує запит, збільшує `requestId` і скидає `mountedRef`.

Отже, `GET /api/drill/due` для шапки виконується:

- при завантаженні сторінки;
- при кожній зміні hash (навігація, Back/Forward);
- після кожного підтвердженого `POST /api/attempts` — через проп `onAttemptConfirmed={refreshDueCount}`, який передається в `<PracticeDrillPage />`.

### Що відбувається на сервері

`fetchDueQueue()` виконує `GET /api/drill/due`. Express викликає `createDrillRouter()` у `apps/api/src/routes/drill.ts`, який викликає `repository.getDueQueue()`. Postgres-реалізація в `apps/api/src/repositories/patterns.ts` виконує один read-only запит:

```sql
SELECT id, word, clue_note, tag, created_at, box_level, next_review_at,
       (COUNT(*) OVER ())::int AS due_count
FROM word_patterns
WHERE next_review_at <= now()
ORDER BY box_level ASC, next_review_at ASC, id ASC
LIMIT 10
```

Повертається `{ patterns, dueCount }`. Віконна функція рахує всі due-слова до `LIMIT 10`, тому `dueCount` може бути більшим за кількість елементів у `patterns`.

---

## Крок 6. Practice Drill: режими та підготовка сесії

### Завантаження режиму за замовчуванням: `loadModes()`

Коли `<PracticeDrillPage />` монтується, `useEffect` викликає `loadModes()`. Вона:

1. скасовує попередній `modeAbortRef` і створює новий `AbortController`;
2. збільшує `modeRequestIdRef` для захисту від пізніх відповідей;
3. викликає `fetchDueQueue(controller.signal)`;
4. якщо відповідь застаріла — виходить;
5. якщо `dueCount > 0`: `dueDisabled = false`, `selectedMode = 'due'`;
6. якщо `dueCount === 0`: `dueDisabled = true`, `selectedMode = 'free'`;
7. виставляє `modeStatus = 'ready'`.

Поки `modeStatus === 'loading'`:

- показується `role="status"` із текстом `Loading due queue…`;
- радіокнопки й **Start Practice Drill** вимкнені (`modeLocked`).

Якщо початковий `GET /api/drill/due` не вдався:

- `modeStatus = 'error'`;
- замість перемикача й кнопки старту показується `role="alert"` із текстом `Could not load the due queue.` і кнопкою **Retry**;
- **Retry** виставляє `modeStatus = 'loading'` і знову викликає `loadModes()`;
- старі пізні відповіді ігноруються завдяки `modeAbortRef` і `modeRequestIdRef`.

У cleanup ефекту запит скасовується, а `modeRequestIdRef` збільшується.

### Перемикач **Due Queue / Free Practice**

Перемикач — це нативний `<fieldset>` із `<legend>Practice mode</legend>` і двома `<input type="radio" name="practice-mode">`:

- `Due Queue` (`value="due"`);
- `Free Practice` (`value="free"`).

`checked` прив'язаний до `selectedMode`, а `onChange` лише виставляє `setSelectedMode('due')` або `setSelectedMode('free')`. Жодного запиту на сервер перемикання не надсилає.

Коли `dueDisabled === true`, радіокнопка **Due Queue** вимкнена. Під час завантаження режиму або підготовки (`modeStatus !== 'ready' || state.kind === 'preparing'`) вимкнені обидві радіокнопки та кнопка старту.

### Запуск: `prepareDrill(mode)`

Клік по **Start Practice Drill** викликає `prepareDrill(selectedMode)`. Функція:

- захищена від повторного запуску через `preparingRef`;
- скасовує попередній `controllerRef` і створює новий `AbortController`;
- збільшує `requestId`;
- переводить стан у `{ kind: 'preparing' }`, очищує відповідь, помилку відповіді, `submissionLockRef` і таймер;
- перевіряє застарілість через `isStale()` після кожного `await`;
- у разі помилки повертає стан `start` з `error` і `retryMode`, щоб **Retry** повторив увесь ланцюжок саме цього режиму.

Поки триває підготовка, показується `role="status"` із текстом `Preparing your drill…`, а елементи керування вимкнені.

#### Гілка **Free Practice** (`mode === 'free'`)

1. `GET /api/patterns` через `fetchPatterns()`.
2. Якщо слів менше п'яти — `POST /api/drill/top-up` через `topUpDrill()`.
3. Після успішного top-up — повторний `GET /api/patterns`.
4. `buildDrillSession(deckPatterns, rng)` вибирає 5 різних слів і будує питання.
5. Якщо слів усе одно менше п'яти — `error: 'not-enough'` і `role="alert"` із текстом `Not enough words to start a drill.`; кнопка старту знову доступна.
6. Інакше стан переходить у `{ kind: 'question', mode: 'free', questions, index: 0, correctCount: 0, submission: null }`.

Помилки на цьому шляху:

- збій `GET /api/patterns` — `Could not load the deck.` із **Retry**;
- збій `POST /api/drill/top-up` — `Could not add Starter Pack words.` із **Retry**.

**Retry** викликає `prepareDrill(preparationRetryMode)`, тобто повторює весь ланцюжок з початку, а не окремий запит.

#### Гілка **Due Queue** (`mode === 'due'`)

1. Свіжий `GET /api/drill/due` через `fetchDueQueue()` — попередній результат завантаження режиму не використовується як джерело сесії.
2. Якщо `dueCount === 0` або `patterns` порожній (наприклад, після **Practice again**, коли всі слова вже не due):
   - `dueDisabled = true`, `selectedMode = 'free'`;
   - стан повертається на стартовий екран без помилки й без питання.
3. Якщо due-слів п'ять або більше:
   - `buildDueQueueSession(duePatterns, [], rng)` бере перші п'ять у порядку API;
   - `GET /api/patterns` і `POST /api/drill/top-up` не викликаються.
4. Якщо due-слів від одного до чотирьох:
   - `GET /api/patterns`;
   - лише якщо вся колода має менше п'яти слів — `POST /api/drill/top-up`, а потім повторний `GET /api/patterns`;
   - `buildDueQueueSession(duePatterns, deckPatterns, rng)` залишає due-слова першими й добирає решту випадковими збереженими словами без дублікатів.
5. Якщо після підготовки не вдалося зібрати п'ять різних слів — `Not enough words to start a drill.` як `role="alert"`, без питання.
6. Інакше стан переходить у `{ kind: 'question', mode: 'due', ... }`.

Помилки в Due Queue:

- збій `GET /api/drill/due` — `Could not load the due queue.` із **Retry**;
- збій `GET /api/patterns` — `Could not load the deck.` із **Retry**;
- збій `POST /api/drill/top-up` — `Could not add Starter Pack words.` із **Retry**.

Усі **Retry** знову запускають `prepareDrill(retryMode)` з початку due-ланцюжка — з нового `GET /api/drill/due`.

### Що відбувається на сервері під час top-up

`POST /api/drill/top-up` обробляє `createDrillRouter()` у `apps/api/src/routes/drill.ts`:

1. перевіряє, що тіло або відсутнє, або є JSON-об'єктом (інакше `400 invalid_request`);
2. викликає `repository.topUpDeck()`.

`topUpDeck()` у `apps/api/src/repositories/patterns.ts`:

1. відкриває транзакцію (`BEGIN`);
2. читає наявні слова з `word_patterns`;
3. рахує `needed = max(0, 5 - existing.length)`;
4. через `selectTopUpCandidates()` вибирає відсутні слова зі Starter Pack у порядку файлу;
5. для кожного кандидата вставляє рядок із CTE `scheduled AS (SELECT now() AS at)`: `created_at = scheduled.at`, `box_level = 1`, `next_review_at = scheduled.at`, використовуючи `ON CONFLICT (word) DO NOTHING`;
6. повертає лише реально вставлені рядки `added` і робить `COMMIT` (у разі помилки — `ROLLBACK`).

Тому додані слова одразу мають `boxLevel: 1` і `nextReviewAt === createdAt`, тобто стають due негайно, і залишаються в колоді після виходу з Practice Drill.

### Що відбувається на сервері під час читання колоди й due-черги

- `GET /api/patterns` -> `createPatternsRouter()` -> `repository.listPatterns()` -> `SELECT ... FROM word_patterns ORDER BY created_at DESC, id DESC`; кожен рядок перетворюється `toWordPattern()` у camelCase-об'єкт із `length = word.length`, `boxLevel` і `nextReviewAt`.
- `GET /api/drill/due` -> `createDrillRouter()` -> `repository.getDueQueue()` -> описаний вище SELECT із `WHERE next_review_at <= now()`, сортуванням і `LIMIT 10`.

---

## Крок 7. Відповідь, оновлення розкладу та повернення на сервер

### Питання, таймер і перше введення

Коли в стані `question` з'являється `currentQuestion`:

- `useLayoutEffect` один раз для цього питання записує `timerRef.current = { question: currentQuestion, startedAt: now() }`. За замовчуванням `now` — це `performance.now()`, монотонний годинник; тести можуть передати власний;
- `useEffect` фокусує поле відповіді (`answerInputRef.current?.focus()`);
- таймер не перезапускається від повторних рендерів, порожніх відправлень чи **Retry** збереження спроби.

### Клік **Submit answer** або Enter: `submitAnswer(event)`

`submitAnswer()`:

1. Викликає `event.preventDefault()`.
2. Перевіряє, що стан — `question`, немає активної `submission` і немає блокування в `submissionLockRef`.
3. Викликає `normalizeAnswer(answer)`. Якщо результат порожній — показує `Enter an answer.` як `role="alert"`, не надсилає запит і не зупиняє таймер.
4. Бере `startedAt` із `timerRef` (або створює його, якщо таймер ще не був ініціалізований) і рахує `solveTimeMs = calculateSolveTimeMs(startedAt, now())`.
5. Викликає `createAttemptInput(currentQuestion, crypto.randomUUID(), answer, solveTimeMs)` — отримує `attemptId`, `patternId`, `solved`, `solveTimeMs`, `mode`, `prompt`.
6. Зберігає payload і питання в `submissionLockRef` — це захист від подвійного кліку ще до оновлення стану.
7. Одразу виставляє `submission = { payload, phase: 'saving', feedback }`, де `feedback` — `Correct.` або `Incorrect. The word is <WORD>.`. Поле відповіді та кнопка **Submit answer** вимкнені; фідбек показується негайно, не чекаючи відповіді сервера.
8. Викликає `sendAttempt(currentQuestion, payload)`.

### `sendAttempt()` -> `saveAttempt()` -> `POST /api/attempts`

`sendAttempt()` викликає `saveAttempt(payload)` з `apps/web/src/api.ts`, який виконує:

```text
POST /api/attempts
Content-Type: application/json
{ attemptId, patternId, solved, solveTimeMs, mode, prompt }
```

На сервері:

1. `apps/api/src/app.ts` парсить JSON (ліміт 10 KB).
2. `createAttemptsRouter()` у `apps/api/src/routes/attempts.ts` викликає `validateNewAttempt(request.body)`.
3. Якщо валідація не пройшла — `400 invalid_attempt` (або `400 invalid_request` для структурно некоректного тіла).
4. Інакше викликається `repository.createAttempt(input)`.

`createAttempt()` у `apps/api/src/repositories/attempts.ts` виконує все в одній транзакції:

1. `BEGIN`.
2. `SELECT pg_advisory_xact_lock(hashtextextended('solve-attempt:' || $1, 0))` — серіалізує запити з однаковим `attemptId`.
3. `findAttempt()` шукає вже наявну спробу за `attempt_id`. Якщо вона є — `COMMIT` і повернення `{ attempt: existing, created: false }` без жодних змін розкладу (роут відповідає `200`).
4. Якщо `patternId > MAX_INT4` — `COMMIT` і `null` (роут перетворює на `404 pattern_not_found`).
5. `INSERT INTO solve_attempts ... ON CONFLICT (attempt_id) DO NOTHING RETURNING ...`. Помилки `23503` (немає такого слова) і `22003` (поза `int4`) перетворюються на `ROLLBACK` і `null` -> `404 pattern_not_found`.
6. Якщо новий рядок вставлено — у **тій самій транзакції** виконується `UPDATE word_patterns`:

```sql
UPDATE word_patterns
SET box_level = CASE
      WHEN $1::boolean THEN LEAST(box_level + 1, 5)
      ELSE 1
    END,
    next_review_at = CASE
      WHEN NOT $1::boolean THEN $2::timestamptz
      ELSE $2::timestamptz + CASE box_level
        WHEN 1 THEN interval '24 hours'
        WHEN 2 THEN interval '72 hours'
        WHEN 3 THEN interval '168 hours'
        WHEN 4 THEN interval '336 hours'
        ELSE interval '720 hours'
      END
    END
WHERE id = $3
RETURNING id
```

`$1` — `inserted.solved`, `$2` — `inserted.created_at.toISOString()`, `$3` — `inserted.pattern_id`.

7. `COMMIT` і повернення `{ attempt, created: true }` -> роут відповідає `201 { attempt }`.

Якщо оновлення не знайшло жодного рядка, кидається помилка, транзакція відкочується — спроба й зміна розкладу не зберігаються. Якщо вставка не відбулася через конфлікт (наприклад, інший письменник без advisory lock), виконується повторний пошук і повернення наявної спроби з `200`.

### Повернення відповіді в браузер

Коли `saveAttempt(payload)` успішно завершується (для `200` або `201`):

1. `sendAttempt()` викликає `onAttemptConfirmed?.()` — це `refreshDueCount` із `App`, який запускає новий `GET /api/drill/due` і оновлює значок **Due Today**. Виклик відбувається до перевірки `aliveRef`, тому навіть якщо гравець уже вийшов із Practice, підтверджена спроба все одно оновить лічильник у шапці.
2. Якщо компонент ще живий, `setState` перевіряє, що поточне питання збігається з тим, для якого прийшла відповідь.
3. `correctCount` збільшується на 1 для правильної відповіді.
4. Якщо це був п'ятий індекс (`index === questions.length - 1`), стан одразу стає `{ kind: 'summary', mode, correctCount }`.
5. Інакше `submission.phase` стає `'confirmed'`, і з'являється кнопка **Next**.

Поки `phase === 'saving'`, показується `Saving your attempt…`; **Next** немає до підтвердження. Кнопка **Next** викликає `goToNextQuestion()`, який очищає відповідь, помилку, `submissionLockRef`, збільшує `index` і скидає `submission`; ефект таймера запускає новий відлік для наступного питання.

### Помилки збереження спроби

- **`404 pattern_not_found`**: `sendAttempt()` розпізнає `ApiError` зі статусом `404` і кодом `pattern_not_found`, ставить `phase: 'deleted'`. Показується `This word was deleted.` як `role="alert"`; **Retry** і **Next** відсутні, спроба не записується, розклад не змінюється. Гравець може піти через **Leave drill**.
- **Будь-яка інша помилка**: `phase: 'error'`, показується `Could not save this attempt.` як `role="alert"` із **Retry**. `retryAttempt()` виставляє `saving` і повторно викликає `sendAttempt()` з тим самим замороженим payload і тим самим `attemptId`. Якщо перша спроба насправді встигла зберегтися, сервер поверне `200 { attempt }` без другого рядка й без повторної зміни розкладу. **Next** залишається недоступним, доки **Retry** не підтвердиться.

### Підсумок і **Practice again**

Після підтвердження п'ятої відповіді показується `You got N of 5 correct.` як `role="status"`, кнопки **Practice again** і **Back to Deck**, без **Next** і шостого питання.

`practiceAgain()` викликає `prepareDrill(state.mode)`:

- після **Free Practice** повторюється free-ланцюжок (`GET /api/patterns` -> за потреби top-up -> reload -> `buildDrillSession`);
- після **Due Queue** повторюється due-ланцюжок, який починається з нового `GET /api/drill/due`; якщо due-слів більше немає (`dueCount: 0`), сторінка повертається на стартовий екран з вибраним **Free Practice** і вимкненим **Due Queue**, без помилки.

**Leave drill** і **Back to Deck** — це посилання на `#deck`. Зміна hash викликає `hashchange` в `App`, Practice розмонтовується, його cleanup скасовує незавершені запити підготовки/режиму. Підтверджені спроби й додані top-up слова залишаються на сервері, а незібрані відповіді та сам Drill Session зникають; після перезавантаження сторінки сесія також втрачається.

---

## Таблиця файлів і функцій

| Файл | Функції / елементи | Роль у потоці |
| --- | --- | --- |
| `apps/web/src/api.ts` | `WordPattern` (`boxLevel`, `nextReviewAt`), `DueQueueResponse`, `fetchDueQueue()`, `fetchPatterns()`, `topUpDrill()`, `saveAttempt()`, `request<T>()`, `ApiError` | Усі HTTP-виклики фронтенду до `/api/drill/due`, `/api/patterns`, `/api/drill/top-up`, `/api/attempts`; єдине місце розбору успішних відповідей і помилок. |
| `apps/web/src/App.tsx` | `App`, `refreshDueCount()`, `useEffect` з `hashchange`, рендер `Due Today: <n>`, проп `onAttemptConfirmed` | Тримає `dueCount`, оновлює його при монтуванні, зміні виду та підтвердженій спробі; приховує значок під час запиту/помилки; передає `refreshDueCount` у Practice. |
| `apps/web/src/lib/route.ts` | `parseViewHash()`, `navigation` | Перетворює `#practice` / `#deck` на активний вид під час навігації. |
| `apps/web/src/views/PracticeDrillPage.tsx` | `PracticeDrillPage`, `loadModes()`, `prepareDrill()`, `sendAttempt()`, `submitAnswer()`, `retryAttempt()`, `goToNextQuestion()`, `practiceAgain()`, `readMonotonicTime()` | Локальний стан режимів, підготовки, питань, таймера, замороженого payload, Retry, підсумку й повторної практики; викликає API та `onAttemptConfirmed`. |
| `apps/web/src/lib/drill.ts` | `buildDueQueueSession()`, `buildDrillSession()`, `buildQuestions()`, `createQuestion()`, `createMaskPrompt()`, `createAnagramPrompt()`, `normalizeAnswer()`, `calculateSolveTimeMs()`, `createAttemptInput()` | Чисті функції вибору п'яти питань, генерації Drill Prompt, перевірки відповіді, підрахунку часу й формування payload спроби. |
| `apps/web/src/components/StatusMessage.tsx` | `StatusMessage` | Рендерить `role="status"` / `role="alert"` і кнопку **Retry** для всіх станів завантаження, підготовки та збереження. |
| `apps/api/src/app.ts` | `createApp()` | Підключає JSON-парсер із лімітом 10 KB, забороняє `OPTIONS`/`HEAD` під `/api`, монтує `createDrillRouter()`, `createAttemptsRouter()` та інші роутери, підключає `errorHandler`. |
| `apps/api/src/routes/drill.ts` | `createDrillRouter()` | Обробляє `GET /drill/due` (повертає `{ patterns, dueCount }`) і `POST /drill/top-up` (перевіряє тіло, повертає `201 { added }`). |
| `apps/api/src/routes/attempts.ts` | `createAttemptsRouter()` | Валідує `POST /attempts`, викликає `repository.createAttempt()`, повертає `201` для нової спроби, `200` для повторного `attemptId`, `404 pattern_not_found`, якщо репозиторій повернув `null`. |
| `apps/api/src/validation.ts` | `validateNewAttempt()` | Перевіряє поля `attemptId`, `patternId`, `solved`, `solveTimeMs`, `mode`, `prompt` і повертає `400 invalid_attempt` для першого невалідного поля. |
| `apps/api/src/repositories/types.ts` | `WordPattern`, `DueQueue`, `PatternsRepository`, `AttemptsRepository`, `Repository` | Контракт між роутами й репозиторіями; містить `boxLevel`, `nextReviewAt`, `getDueQueue()`, `topUpDeck()`, `createAttempt()`. |
| `apps/api/src/repositories/patterns.ts` | `createPostgresPatternsRepository()`, `toWordPattern()`, `selectTopUpCandidates()`, `listPatterns()`, `topUpDeck()`, `getDueQueue()` | SQL для читання колоди, створення слів із `box_level = 1` / `next_review_at = created_at`, top-up у транзакції та due-черги з `COUNT(*) OVER ()`. |
| `apps/api/src/repositories/attempts.ts` | `createPostgresAttemptsRepository()`, `createAttempt()`, `findAttempt()`, `toSolveAttempt()` | Транзакція `POST /api/attempts`: advisory lock за `attemptId`, ідемпотентність, вставка `solve_attempts` і атомарний `UPDATE word_patterns` з інтервалами 24/72/168/336/720 годин. |
| `apps/api/migrations/002_review_schedule.sql` | SQL-міграція | Додає `box_level` (1–5, `NOT NULL DEFAULT 1`) і `next_review_at` (`timestamptz NOT NULL`) до `word_patterns`, бекфілить наявні рядки значенням `created_at`. |
| `apps/api/src/test/fakeRepository.ts` | `createFakeRepository()` | In-memory реалізація для unit/Supertest тестів із тими самими правилами розкладу, черги й ідемпотентності. |

---

## Захист від гонок і граничні випадки в клієнті

1. **Пізні відповіді.** `App` використовує `AbortController` + `dueRequestIdRef`; `PracticeDrillPage` — окремі `modeAbortRef`/`modeRequestIdRef` для `loadModes()` і `controllerRef`/`requestId` для `prepareDrill()`. Відповідь старого запиту не може перезаписати новіший стан.
2. **Повторний клік / подвійна відправка.** `preparingRef` не дає запустити дві підготовки; `submissionLockRef` і `state.submission` блокують повторний submit; однаковий `attemptId` на сервері гарантує відсутність дубля рядка й повторного оновлення розкладу.
3. **Перемикання режиму без запиту.** `onChange` радіокнопок лише змінює `selectedMode`; підготовка починається тільки з **Start Practice Drill** або **Practice again**.
4. **Застарілий due-стан.** Due Queue завжди робить свіжий `GET /api/drill/due` під час старту, тому зміни в колоді між відкриттям сторінки й натисканням старту враховуються; якщо due-слів уже немає, повертається стартовий екран із **Free Practice**.
5. **Таймер.** `performance.now()` монотонний; час у фоновій вкладці природно враховується; значення обмежується `0..600000`; перший валідний submit фіксує `solveTimeMs` і payload, Retry його не перераховує.
6. **Втрата зв'язку після успішної спроби.** Якщо клієнт не отримав відповідь, але сервер уже вставив спробу, **Retry** з тим самим `attemptId` отримає `200 { attempt }` і не створить другий запис.
7. **Видалене слово.** Якщо слово видалили під час сесії, `POST /api/attempts` поверне `404 pattern_not_found`; клієнт покаже `This word was deleted.` без **Retry** і **Next**, а сервер не змінить розклад.
8. **Вихід із Practice.** Підтверджені спроби вже збережені; top-up слова залишилися в колоді; невідправлені питання зникають; незавершені запити підготовки скасовуються.

---

## Крок 8. Тести, E2E та документація

### Unit і компонентні тести

- `apps/web/src/api.test.ts` — `fetchDueQueue()` передає `AbortSignal` і повертає `{ patterns, dueCount }`; `topUpDrill()`, `saveAttempt()` (обидва `200`/`201`) та інші endpoint-функції.
- `apps/web/src/lib/drill.test.ts` — `buildDueQueueSession()`: due-слова першими в порядку API, добір випадкових filler-слів без дублікатів, використання лише перших п'яти due-слів, порожній результат, якщо слів менше п'яти.
- `apps/web/src/App.test.tsx` — значок **Due Today** після успішного `GET /api/drill/due`, приховування під час оновлення/помилки, оновлення на `hashchange` і після підтвердженої спроби, ігнорування пізніх відповідей.
- `apps/web/src/views/PracticeDrillPage.test.tsx` — `Loading due queue…`, вибір Due Queue/Free Practice за `dueCount`, вимкнений Due Queue при нулі, перемикання без запиту, обидва ланцюжки підготовки, top-up і reload, нуль due під час старту, `Not enough words to start a drill.`, усі Retry-гілки, Retry спроби з тим самим payload, `404 pattern_not_found`, таймер, підсумок і **Practice again** у тому самому режимі.
- `apps/api/src/routes/drill.test.ts` — `GET /api/drill/due`, `POST /api/drill/top-up`, помилки валідації, `500`, заборонені методи.
- `apps/api/src/routes/attempts.test.ts`, `apps/api/src/repositories/attempts.db.test.ts`, `apps/api/src/repositories/drill.db.test.ts`, `apps/api/src/test/fakeRepository.test.ts` — контракт спроб, ідемпотентність, оновлення розкладу, DST-арифметика, конкурентні запити, top-up і due-черга з реальним PostgreSQL.

### Playwright

- `e2e/review-queue.spec.ts` — значок **Due Today**, Due Queue за замовчуванням, підготовка п'яти due-слів без запитів до колоди/top-up, правильні відповіді підвищують Box Level і зменшують лічильник, неправильні залишають слово due, обробка слова, видаленого перед збереженням спроби, **Free Practice** ігнорує чергу, але оновлює розклад і значок, **Practice again** після Due Queue з нулем due повертає **Free Practice**, частковий top-up для 1–4 due-слів, Retry для збоїв `GET /api/drill/due`, `GET /api/patterns`, `POST /api/drill/top-up`.
- `e2e/practice.spec.ts` — Free Practice, top-up короткої/порожньої колоди, п'ять реальних спроб, збереження після reload, Retry підготовки, перехід на Deck.
- `e2e/stats.spec.ts` — перевірка, що статистика й Most-Missed не змінюються від нових полів розкладу; разом із mutating-тестами використовує `assertDeckHasNoHistory()` перед заміною колоди.
- `e2e/solver.spec.ts`, `e2e/deck.spec.ts` — регресійні перевірки збереження й видалення слів.

### Документація

Оновлено `docs/architecture/README.md`, `backend.md`, `data-model.md`, `frontend.md` і `decisions.md` (записи про Story 6, включно з кроками 4–8 та подальшими виправленнями E2E-ізоляції). Цей документ разом із `steps-1-2-backend-flow-uk.md` утворює повний опис шляху Story 6 від кліку в браузері до даних у PostgreSQL.
