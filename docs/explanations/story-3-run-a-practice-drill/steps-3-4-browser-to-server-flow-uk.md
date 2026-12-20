# Story 3, кроки 3–4: шлях від кліку в браузері до даних на сервері

Цей документ описує поточну реалізацію клієнта та підготовки Practice Drill: API-клієнт і чисті helpers на кроку 3, старт/завантаження/топап і показ першого питання на кроку 4.

## Загальна схема

```text
Браузер
  -> header/hash navigation (App.tsx)
  -> PracticeDrillPage.prepareDrill()
  -> api.ts: fetchPatterns() або topUpDrill()
  -> Vite proxy у development або Express у production
  -> app.ts mounts /api routes
  -> patterns route / drill route
  -> Repository / Postgres
  -> JSON-відповідь
  -> lib/drill.ts buildDrillSession()
  -> React змінює стан на question і фокусується input
```

## 1. Відкрити екран Practice

Користувач натискає посилання Practice або переходить за hash `#practice`.

У файлі `apps/web/src/App.tsx`:

- `parseViewHash(window.location.hash)` визначає активний View.
- handler `hashchange` оновлює стан `activeView`.
- при `activeView === 'practice'` React рендерить `<PracticeDrillPage />`.
- посилання має `aria-current="page"` для активного View.

Зміна hash не створює окремого HTTP-запиту за сторінкою: це клієнтська навігація. Сама підготовка Drill починається окремо кнопкою `Start Practice Drill`.

## 2. Натискання `Start Practice Drill`

Компонент у `apps/web/src/views/PracticeDrillPage.tsx` має стан:

- `start` — стартовий екран;
- `preparing` — йде підготовка;
- `question` — сесія створена і показується питання.

Кнопка викликає `prepareDrill()` у JSX-обробнику `onClick`.

На початку `prepareDrill()`:

1. перевіряє `preparingRef.current`, щоб не дозволити паралельний повторний старт;
2. скасовує попередній `AbortController`, якщо такий існує;
3. створює новий controller і request id;
4. переводить стан у `preparing`;
5. очищає текст поля відповіді.

Локальні refs захищають від:

- подвійного натискання;
- пізньої застарілої відповіді;
- оновлення стану після unmount;
- одночасного виконання кількох підготовок.

При unmount окремий `useEffect` збільшує request id і викликає `abort()` у поточного controller.

## 3. Перша перевірка колоди

Крок викликає:

```ts
fetchPatterns(controller.signal)
```

Функція знаходиться в `apps/web/src/api.ts`. Це тонкий API-клієнт:

- `fetchPatterns(signal)` робить `GET /api/patterns`;
- передає `AbortSignal` у `fetch` через спільний `request<T>`;
- розбирає JSON-відповідь;
- повертає `{ patterns: WordPattern[] }`;
- успішний HTTP-відповідь не має помилки;
- неуспішну JSON-помилку перетворює на `ApiError(status, code, message)`.

Якщо відповідь прийшла після скасування або старої підготовки, перевірка `isStale()` припиняє обробку.

### На сервері

Маршрутний ланцюжок:

1. `apps/api/src/server.ts` створює repository і передає його в `createApp(...)`.
2. `apps/api/src/app.ts` підключає `createPatternsRouter(repository)` під `/api`.
3. Express додає маршрут `GET /api/patterns` з `createPatternsRouter()` у `apps/api/src/routes/patterns.ts`.
4. Обробник викликає `repository.listPatterns()`.
5. Реалізація Postgres у `apps/api/src/repositories/patterns.ts` виконує:

```sql
SELECT id, word, clue_note, tag, created_at
FROM word_patterns
ORDER BY created_at DESC, id DESC
```

6. Рядок PostgreSQL перетворюється на `WordPattern` у `toWordPattern()`:
   - `length` обчислюється з `word.length`;
   - `clueNote` і `tag` беруться з nullable-полів;
   - `createdAt` перетворюється в UTC ISO-рядок через `toISOString()`.
7. Route повертає `{ patterns: [...] }`.

У development браузер звертається відносно до `/api/patterns`; Vite proxy перенаправляє запит до Express на порту API. У production Express віддає і фронтенд, і `/api` з одного сервісу.

## 4. Колода містить менше п’яти слів

Якщо перший `GET /api/patterns` повернув менше п’яти елементів, `prepareDrill()` викликає:

```ts
topUpDrill(controller.signal)
```

Функція в `apps/web/src/api.ts` робить:

```http
POST /api/drill/top-up
```

У спеціальному кроку 3–4 це виконання без тіла. Для запиту використовується той самий `request<T>` та поточний `AbortSignal`.

### На сервері топапу

1. `apps/api/src/app.ts` підключає `createDrillRouter(repository)` під `/api`.
2. `apps/api/src/routes/drill.ts` оголошує `POST /api/drill/top-up`.
3. Route перевіряє, що необов’язкове тіло не є невалідним JSON-об’єктом або `primitive`.
4. Викликається `repository.topUpDeck()`.
5. Реалізація в `apps/api/src/repositories/patterns.ts` відкриває окреме Postgres-підключення і стартує транзакцію:

```text
BEGIN
  SELECT всі поточні слова
  обчислити потрібну кількість: max(0, 5 - кількість колоди)
  вибрати невживані записи Starter Pack у порядку файлу
  вставити кожен record через INSERT ... ON CONFLICT (word) DO NOTHING
COMMIT
```

Список Starter Pack завантажується з `data/seed.json` функцією `readStarterPack()` у `apps/api/src/db/starterPack.ts`.

Конфлікти допустимі: якщо слово вже було додане паралельним запитом, `INSERT` повертає нуль рядків і його не включають у `added`. Усі зміни відбуваються в одній транзакції. При помилці виконується `ROLLBACK`; при успіху — `COMMIT`.

Route повертає:

```json
{
  "added": ["вставлені WordPattern-и"]
}
```

Якщо колода вже має п’ять або більше слів, топап не викликається клієнтом взагалі. Для серверного `topUpDeck()` це також гарантує порожній `added`, коли потрібна кількість дорівнює нулю.

## 5. Повторне завантаження після топапу

Після успішного top-up `prepareDrill()` знову викликає `fetchPatterns(controller.signal)`.

Повторний `GET /api/patterns` потрібен, щоб отримати реальні `patternId` для нових рядків Starter Pack та оновлений список deck. Далі клієнт рахує сесію саме з серверної відповіді, а не з локального `added` масиву.

Це дає таку послідовність:

```text
Коротка колода:
  GET /api/patterns
  POST /api/drill/top-up
  GET /api/patterns

Колода ≥ 5:
  GET /api/patterns
```

## 6. Помилки і Retry

`prepareDrill()` розділяє три сценарії:

- помилка початкового або повторного завантаження — `Could not load the deck.`;
- помилка top-up — `Could not add Starter Pack words.`;
- reload повернув менше п’яти елементів — `Not enough words to start a drill.`.

Повідомлення рендерить спільний `apps/web/src/components/StatusMessage.tsx`:

- завантаження використує `role="status"`;
- помилки — `role="alert"`;
- `onRetry` викликає `prepareDrill()` ще раз.

Кнопка `Retry` повторює весь ланцюжок з самого початку: знову `GET`, потім за потреби `POST`, потім повторний `GET`. Це важливіше за повтор лише однієї останньої HTTP-функції.

Клієнт приховує `body` помилки від сервера в класі `ApiError`, але поточний UI кроку 4 показує саме стабільний текст контракту, не залежно від коду помилки.

## 7. Створення п’яти питань

Коли сервер повернув достатню колоду, викликається:

```ts
buildDrillSession(deckPatterns, rng)
```

Функція в `apps/web/src/lib/drill.ts`:

1. перевіряє, що є щонайменше 5 pattern-и;
2. копіює масив deck;
3. частковим Fisher–Yates вибирає 5 різних pattern-ів без повторів;
4. для кожного pattern-а випадково вибирає `mask` або `anagram`;
5. генерує `prompt`;
6. повертає рівно максимум 5 тимчасових об’єктів:

```ts
interface DrillQuestion {
  patternId: number;
  word: string;
  mode: 'mask' | 'anagram';
  prompt: string;
}
```

Режим задається ін’єктованим `rng`, за замовчуванням це `Math.random`. Це дозволяє тестам повторювати ту саму послідовність.

### Mask prompt

`createMaskPrompt(word, rng)`:

- бере літери у верхньому регістрі;
- приховує `max(1, floor(length / 2))` позицій;
- частково перемішує масив позицій;
- об’єднує літери і `_` через один пробіл.

Приклад: для `SLATE` може бути `_ _ A T E`.

### Anagram prompt

`createAnagramPrompt(word, rng)`:

- перемішує літери Fisher–Yates-подібно;
- якщо shuffle залишив word незмінним, робить один bounded fallback — замінює літеру на першу відмінну літеру;
- для слова з усіх однакових літер повертає `null`, тому неможливий режим anagram не реаліізується.

Якщо anagram неможливий або shuffle дає нестабільний fallback, `createQuestion()` використовує Mask mode.

## 8. Показ першого питання

Після успішного створення:

```ts
setState({ kind: 'question', questions, index: 0 })
```

React рендерить у `PracticeDrillPage`:

- заголовок `Question 1 of 5`;
- текст `Drill Prompt`;
- сам prompt у `<p>`;
- доступне поле `Your answer`.

Для цього поля існує `answerInputRef`. Ефект залежить від `currentQuestion` і викликає `.focus()` після появи нового питання. На поточному кроку поле не має submit-кнопки: обробка відповіді відкладена до наступного кроку.

## 9. Допоміжні функції для наступного кроку

Кроки 3–4 вже додали helpers для майбутньої відправки відповіді, хоча поточний UI їх не викликає:

- `normalizeAnswer(value)` видаляє пробіли і переводить текст у верхній регістр;
- `calculateSolveTimeMs(startedAt, submittedAt)` округлює час і клемпить його до `0–600000` ms;
- `createAttemptInput(...)` збирає повний payload:
  `attemptId`, `patternId`, `solved`, `solveTimeMs`, `mode`, `prompt`;
- `saveAttempt(input)` у `apps/web/src/api.ts` викликає `POST /api/attempts`.

### Якщо цей payload буде відправлено пізніше

1. `apps/api/src/app.ts` підключає `createAttemptsRouter(repository)`.
2. `apps/api/src/routes/attempts.ts` перевіряє всі поля через `validateNewAttempt()`.
3. Repository перевіряє існуючий `attemptId`; повтор повертає вже записану attempt як `200` без повторного insert.
4. Новий attempt зберігається в PostgreSQL таблиці `solve_attempts` через `apps/api/src/repositories/attempts.ts`.
5. Використовується `ON CONFLICT (attempt_id) DO NOTHING`, тому дві одночасні відправки не створять двох рядків.

## Межі поточної реалізації

Кроки 3–4 завершують підготовку сесії та показ першого question UI. На поточний момент:

- старт колоди викликає серверні `GET` і за потреби `POST top-up`;
- питання генеруються повністю в браузері;
- дані колоди беруться з PostgreSQL через API;
- клік Submit, таймер, feedback, POST `/api/attempts`, Next і summary ще не реалізовані;
- `saveAttempt()` є готовим API-клієнтом, але не викликається компонентом під час кроку 4.
