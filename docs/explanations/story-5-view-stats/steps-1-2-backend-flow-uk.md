# Story 5: як працюють кроки 1–2 — шар даних статистики та `GET /api/stats`

Цей документ пояснює, що саме було зроблено в кроках 1–2 плану Story 5 «View stats»:

- **Крок 1** — типи статистики, спільна функція округлення `toStatsGroup()`, Postgres-репозиторій статистики з чотирма SQL-запитами, відповідна реалізація `getStats()` у fake-репозиторії та підключення репозиторію в `server.ts`.
- **Крок 2** — HTTP-маршрут `GET /api/stats` у `routes/stats.ts`, його монтування в `app.ts` і тести маршруту.

## Важливо: екрана Stats із запитом до API у браузері ще немає

На момент завершення кроків 1–2 фронтенд Stats (View) ще не реалізований — це кроки 3–6 плану. У `apps/web/src/App.tsx` для `#stats` рендериться `StatsPlaceholderPage` із текстом `This view is coming soon.`. У `apps/web/src/api.ts` ще немає функції `fetchStats()` або типів `Stats`.

Тому «клік у браузері» нижче описаний у двох частинах:

1. **Що відбувається зараз:** клік по посиланню **Stats** лише змінює hash на `#stats` і показує заглушку; жодного запиту до `/api/stats` не надсилається.
2. **Що буде після кроків 3–6:** майбутній `StatsPage` викличе `fetchStats()`, який через `request<T>()` надішле `GET /api/stats`.

Сам серверний шлях `GET /api/stats` уже повністю робочий і перевіряється тестами Supertest у `apps/api/src/routes/stats.test.ts` (через `createApp()` і fake-репозиторій) та інтеграційними тестами з реальним Postgres у `apps/api/src/repositories/stats.db.test.ts`.

## Що відбувається зараз після кліку **Stats** у браузері

1. У шапці `apps/web/src/App.tsx` масив `navigation` із `apps/web/src/lib/route.ts` містить посилання **Stats** з `href="#stats"`.
2. Клік по посиланню змінює `window.location.hash` на `#stats`. Браузер не робить HTTP-запиту до API — змінюється лише hash.
3. `App` слухає подію `hashchange`; обробник викликає `parseViewHash(window.location.hash)` із `apps/web/src/lib/route.ts`. Функція повертає `'stats'`.
4. `App` оновлює стан `activeView` і в `main` рендерить гілку `else` — компонент `StatsPlaceholderPage`. На екрані з’являється заголовок **Stats** і текст `This view is coming soon.`.
5. Жодного `fetch`, жодного звернення до Express або Postgres на цьому етапі немає: заглушка не використовує ані `apps/web/src/api.ts`, ані серверний `GET /api/stats`.

## Майбутній клік **Stats**: очікуваний шлях від браузера до сервера

Коли Stats (View) буде реалізовано в кроках 3–6:

1. Клік по **Stats** так само змінить hash на `#stats`, і `App` змонтує `<StatsPage />` замість заглушки.
2. `StatsPage` викличе `fetchStats()` із `apps/web/src/api.ts`, яка використає спільний `request<Stats>('/api/stats')`.
3. `request<T>()` викличе `fetch('/api/stats')`. Відносний URL працює і в розробці, і в production:
   - у розробці Vite проксіює всі запити `/api/*` з `localhost:5173` на Express `localhost:3001` (налаштування `server.proxy` у `apps/web/vite.config.ts`);
   - у production Express віддає і зібраний фронтенд, і API з одного origin.
4. Express передає запит до `createStatsRouter(repository)` — маршрут описаний нижче.
5. Сервер повертає JSON-об’єкт `{ byLength, byTag, mostMissed, untaggedWords }` без обгортки. `request<T>()` парсить його й повертає у `fetchStats()`, а `StatsPage` зберігає результат у локальному стані та рендерить графіки й таблиці.

## Спільна схема запиту на сервері

У `apps/api/src/server.ts` створюється один об’єкт `repository` типу `Repository`, який об’єднує Postgres-реалізації трьох наборів методів:

```ts
const repository: Repository = {
  ...createPostgresPatternsRepository(getPool, readStarterPack()),
  ...createPostgresAttemptsRepository(getPool),
  ...createPostgresStatsRepository(getPool),
};
```

Важливі деталі:

- `createPostgresStatsRepository(getPool)` отримує **функцію-обгортку** `getPool`, а не готовий пул. Пул створюється ліниво й викликається лише всередині методу `getStats()`, тому імпорт `server.ts` у тестах не потребує `DATABASE_URL` і не відкриває з’єднання з БД.
- `createApp({ repository, dictionaryWords })` із `apps/api/src/app.ts` створює Express-застосунок: встановлює `express.json({ limit: '10kb' })`, монтує роутери (серед них `createStatsRouter(repository)`), додає обробник `/api` 404 та фінальний `errorHandler`.
- `startServer()` у `server.ts` перед запуском HTTP-сервера виконує `initializeDatabase(getPool())` (міграції та одноразовий seed), а в production також підключає `serveFrontend(app, webDist)`.

## Крок 1: шар даних статистики

### Контракт типів

У `apps/api/src/repositories/types.ts` додані типи:

- `StatsGroup` — `{ attempts, solved, accuracy, averageSolveTimeMs }`;
- `LengthStatsGroup extends StatsGroup` — додає `length: number`;
- `TagStatsGroup extends StatsGroup` — додає `tag: string`;
- `MostMissedWord` — `{ patternId, word, unsolvedCount, lastAttemptAt }`;
- `Stats` — `{ byLength, byTag, mostMissed, untaggedWords }`;
- `StatsRepository` — `{ getStats(): Promise<Stats> }`.

Інтерфейс `Repository` тепер розширює `PatternsRepository`, `AttemptsRepository` і `StatsRepository`. Завдяки цьому `createStatsRouter(repository)` працює з абстрактним інтерфейсом, а тести можуть підставити fake-репозиторій замість Postgres.

### Спільна функція округлення `toStatsGroup()`

SQL не використовує `ROUND`: щоб Postgres-репозиторій і fake-репозиторій не розійшлися в округленні, обидва передають сирі підсумки в одну чисту функцію `toStatsGroup(totals)` із `apps/api/src/repositories/stats.ts`:

```ts
export interface StatsTotals {
  /** Must be at least 1; groups with no attempts are omitted before calling toStatsGroup. */
  attempts: number;
  solved: number;
  solvedTimeSumMs: number;
}

export function toStatsGroup(totals: StatsTotals): StatsGroup {
  if (totals.attempts < 1) {
    throw new RangeError('toStatsGroup requires at least one attempt');
  }

  return {
    attempts: totals.attempts,
    solved: totals.solved,
    accuracy: Math.round((totals.solved * 1000) / totals.attempts) / 1000,
    averageSolveTimeMs:
      totals.solved === 0 ? null : Math.round(totals.solvedTimeSumMs / totals.solved),
  };
}
```

- `accuracy` — частка правильних спроб, округлена до трьох знаків після коми: `Math.round((solved * 1000) / attempts) / 1000`. Наприклад, `1/16 → 0.063`, `2/3 → 0.667`.
- `averageSolveTimeMs` — середнє `solveTimeMs` лише за **правильними** спробами, округлене до цілого: `Math.round(solvedTimeSumMs / solved)`. Якщо правильних спроб немає, повертається `null`. Нульове середнє (`0`) є валідним числом.
- `attempts < 1` кидає `RangeError`: групи без спроб взагалі не повинні створюватися (їх відсікають запити й fake-репозиторій), а захисна перевірка не дає випадково отримати `NaN` в `accuracy`.

### Postgres-репозиторій: `createPostgresStatsRepository()`

`createPostgresStatsRepository(getPool)` із `apps/api/src/repositories/stats.ts` повертає об’єкт із методом `getStats()`. Метод бере пул (`const pool = getPool()`) і послідовно виконує **чотири read-only SELECT-запити** без транзакції. Дані читаються з двох таблиць, створених у `apps/api/migrations/001_initial_schema.sql`:

- `word_patterns` — збережені `WordPattern`: `id`, `word`, `clue_note`, `tag`, `created_at`;
- `solve_attempts` — записані `SolveAttempt`: `id`, `attempt_id`, `pattern_id` (зовнішній ключ на `word_patterns(id)` із `ON DELETE CASCADE`), `solved`, `solve_time_ms`, `mode`, `prompt`, `created_at`.

#### 1. `byLength`

```sql
SELECT length(p.word) AS length,
       COUNT(*) FILTER (WHERE a.id IS NOT NULL)::int AS attempts,
       COUNT(*) FILTER (WHERE a.solved)::int AS solved,
       COALESCE(SUM(a.solve_time_ms) FILTER (WHERE a.solved), 0)::bigint AS solved_time_sum
FROM solve_attempts a
JOIN word_patterns p ON p.id = a.pattern_id
GROUP BY length(p.word)
ORDER BY length(p.word) ASC
```

- `JOIN` відсікає спроби без наявного `WordPattern` (хоча каскадне видалення й так прибирає їх).
- `length(p.word)` обчислюється з самого слова, окремої колонки `length` у БД немає.
- `COUNT(*) FILTER (WHERE a.solved)` рахує правильні спроби, `SUM(...) FILTER (WHERE a.solved)` — суму часу лише за правильними. `COALESCE(..., 0)` перетворює `NULL` (коли правильних спроб немає) на `0`; `::bigint` повертає суму рядком, тому в JS вона перетворюється через `Number(row.solved_time_sum)`.
- Групи без спроб не потрапляють у результат, бо запит стартує з `solve_attempts`. Сортування — за довжиною за зростанням (`ASC`).
- Кожен рядок мапиться у `{ length: row.length, ...toStatsGroup({ attempts, solved, solvedTimeSumMs }) }`.

#### 2. `byTag`

```sql
SELECT p.tag AS tag,
       COUNT(*)::int AS attempts,
       COUNT(*) FILTER (WHERE a.solved)::int AS solved,
       COALESCE(SUM(a.solve_time_ms) FILTER (WHERE a.solved), 0)::bigint AS solved_time_sum
FROM solve_attempts a
JOIN word_patterns p ON p.id = a.pattern_id
WHERE p.tag IS NOT NULL
GROUP BY p.tag
ORDER BY p.tag COLLATE "C" ASC
```

- `WHERE p.tag IS NOT NULL` виключає слова без Tag із групи `byTag` (але вони й далі враховуються в `byLength`).
- `ORDER BY p.tag COLLATE "C" ASC` задає детермінований ASCII/кодувальний порядок, незалежний від локалі БД. Наприклад, `a-b < ab < b`.
- Кожен рядок мапиться у `{ tag: row.tag, ...toStatsGroup({ ... }) }`.

#### 3. `mostMissed`

```sql
SELECT p.id AS pattern_id,
       p.word AS word,
       COUNT(*) FILTER (WHERE NOT a.solved)::int AS unsolved_count,
       MAX(a.created_at) AS last_attempt_at
FROM solve_attempts a
JOIN word_patterns p ON p.id = a.pattern_id
GROUP BY p.id, p.word
HAVING COUNT(*) FILTER (WHERE NOT a.solved) > 0
ORDER BY unsolved_count DESC, last_attempt_at DESC, p.id ASC
LIMIT 10
```

- `HAVING ... > 0` залишає лише збережені слова, які мають хоча б одну неправильну спробу.
- `unsolved_count` — кількість неправильних спроб.
- `lastAttemptAt` — `MAX(a.created_at)` за **усіма** спробами цього слова, зокрема й правильними (остання спроба будь-якого результату).
- Порядок: `unsolvedCount` за спаданням, далі `lastAttemptAt` за спаданням, далі `patternId` за зростанням. `LIMIT 10` обмежує список десятьма словами.
- У JS `row.last_attempt_at` — це `Date`; він перетворюється на UTC ISO 8601 через `row.last_attempt_at.toISOString()`. Поля `snake_case` мапляться в `camelCase`: `pattern_id → patternId`, `unsolved_count → unsolvedCount`.

#### 4. `untaggedWords`

```sql
SELECT COUNT(*)::int AS untagged_words
FROM word_patterns
WHERE tag IS NULL
```

Рахує всі збережені `WordPattern` без Tag — незалежно від того, чи були для них спроби. Це число потрібне Stats (View), щоб показати примітку про відсутність Tag у графіку.

Після чотирьох запитів метод повертає об’єкт `Stats`:

```ts
return {
  byLength: lengthResult.rows.map(...),
  byTag: tagResult.rows.map(...),
  mostMissed: missedResult.rows.map(...),
  untaggedWords: untaggedResult.rows[0]?.untagged_words ?? 0,
};
```

Статистика обчислюється «наживо» з поточних рядків, не зберігається в окремій таблиці чи materialized view і не має фільтра за датами. Якщо `WordPattern` видалити через `DELETE /api/patterns/:id`, Postgres каскадно видалить його `SolveAttempt`, і наступний `GET /api/stats` уже не враховуватиме ні слово, ні його спроби. Для кроків 1–2 нові міграції не знадобилися.

### Fake-репозиторій для тестів

`apps/api/src/test/fakeRepository.ts` містить in-memory `createFakeRepository()`, який використовується unit-тестами та Supertest-тестами маршрутів. Його `getStats()` повторює поведінку SQL:

- будує `patternById = new Map(...)` і `joined`, зіставляючи кожну спробу з її `WordPattern` (спроби з неіснуючим `patternId` ігноруються, як і в SQL `JOIN`);
- допоміжна `addAttemptTotals()` накопичує `attempts`, `solved` і `solvedTimeSumMs` окремо для довжини та для непорожнього Tag;
- `compareCodeUnits(a, b)` сортує Tag через `<`/`>`, тобто за кодовими одиницями, без `localeCompare`, щоб відповідати `COLLATE "C"`;
- `mostMissed` фільтрує слова з `unsolvedCount > 0`, сортує за `unsolvedCount` (спадання), `lastAttemptAt` (спадання) і `patternId` (зростання), бере перші 10 і форматує час через `new Date(ms).toISOString()`;
- `untaggedWords` рахує всі `patterns`, у яких `tag === null`;
- для округлення викликає ту саму `toStatsGroup()`.

Fake-репозиторій не є production-сховищем: він існує лише для швидких тестів і має збігатися з Postgres за контрактом.

## Крок 2: маршрут `GET /api/stats`

### Обробник у `routes/stats.ts`

`apps/api/src/routes/stats.ts` містить функцію `createStatsRouter(repository)`:

```ts
import { Router } from 'express';
import type { Repository } from '../repositories/types.ts';

export function createStatsRouter(repository: Repository): Router {
  const router = Router();

  router.get('/stats', async (_request, response) => {
    response.json(await repository.getStats());
  });

  return router;
}
```

Особливості маршруту:

- Запит не має тіла й не потребує обов’язкових query-параметрів. Обробник не читає `request.query`, тому невідомі параметри (наприклад, `?from=2020-01-01&unknown=1`) просто ігноруються.
- Валідація тут не потрібна: у запиті немає полів, які треба перевіряти.
- Успішна відповідь — `200` і **без обгортки**: одразу об’єкт `{ byLength, byTag, mostMissed, untaggedWords }`. Це виняток із правила «обгортати під названим полем», зафіксований контрактом для stats і version.
- Якщо `repository.getStats()` кидає помилку, Express 5 автоматично передає відхилений проміс до `errorHandler` із `apps/api/src/errors.ts`. Той логує безпечне повідомлення без деталей підключення й повертає `500 { "error": { "code": "internal_error", "message": "Something went wrong." } }`.
- Маршрут зареєстрований лише для `GET`. Запити `POST`, `PATCH`, `PUT` або `DELETE` на `/api/stats` не мають обробника й потрапляють до загального `/api` 404 у `createApp()`, який повертає `404 not_found`.

### Монтування в `app.ts`

`apps/api/src/app.ts` у `createApp()` монтує роутер перед обробником `/api` 404 та `errorHandler`:

```ts
app.use('/api', versionRouter);
...
app.use('/api', createAttemptsRouter(repository));
app.use('/api', createStatsRouter(repository));

app.use('/api', (request, response) => {
  response.status(404).json({ error: { code: 'not_found', ... } });
});

app.use(errorHandler);
```

`express.json({ limit: '10kb' })` виконується для всіх запитів, але `GET /api/stats` не має тіла, тому парсер його не змінює. Запит проходить ланцюжок middleware і потрапляє до `router.get('/stats', ...)`.

## Повний шлях запиту `GET /api/stats`

```text
Майбутній клік Stats у браузері (кроки 3–6)
  -> App.tsx: hash #stats -> parseViewHash() -> <StatsPage />
  -> fetchStats() у apps/web/src/api.ts -> request<Stats>('/api/stats')
  -> fetch('/api/stats')
  -> у розробці Vite proxy (apps/web/vite.config.ts) -> Express
     у production Express віддає API і frontend з одного origin
  -> apps/api/src/app.ts: createApp()
  -> createStatsRouter(repository) у routes/stats.ts
  -> router.get('/stats') -> repository.getStats()
  -> production: createPostgresStatsRepository(getPool).getStats()
       -> pool = getPool()
       -> SELECT ... GROUP BY length(p.word) ORDER BY length ASC      (byLength)
       -> SELECT ... WHERE p.tag IS NOT NULL ORDER BY p.tag COLLATE "C" (byTag)
       -> SELECT ... HAVING unsolved > 0 ORDER BY ... LIMIT 10        (mostMissed)
       -> SELECT COUNT(*) ... WHERE tag IS NULL                      (untaggedWords)
       -> toStatsGroup() для кожної групи length/tag
       -> toISOString() для lastAttemptAt
       -> повертає Stats
  -> response.json(stats) -> 200 { byLength, byTag, mostMissed, untaggedWords }
  -> (у майбутньому) request<T>() парсить JSON -> StatsPage рендерить дані
```

У тестах замість Postgres використовується `createFakeRepository()`: `createApp({ repository: createFakeRepository(...), dictionaryWords })` передає той самий інтерфейс `Repository`, тому маршрут і контракт відповіді перевіряються без реальної БД.

## Тести та перевірки

- `apps/api/src/repositories/stats.test.ts` — unit-тести `toStatsGroup()`: округлення точності до трьох знаків, округлення середнього часу до цілого, `null` за відсутності правильних спроб, нульове середнє та `RangeError` для групи з нулем спроб.
- `apps/api/src/test/fakeRepository.test.ts` — перевірки fake `getStats()`: порожній репозиторій, групування за довжиною й Tag, порядок і округлення, `untaggedWords`, `mostMissed` із лімітом і tie-break, каскадне видалення.
- `apps/api/src/repositories/stats.db.test.ts` — інтеграційні тести з реальним Postgres через `useTestDatabase()`: порожня БД, групування й округлення, `COLLATE "C"` і `null` середнє, група довжини лише з неправильними спробами, `mostMissed` із tie-break/лімітом/UTC-часом, `untaggedWords`, видалення слова й виключення його спроб зі статистики.
- `apps/api/src/routes/stats.test.ts` — Supertest-тести `GET /api/stats`: порожній результат `200`, групування/порядок/округлення без обгортки, ліміт `mostMissed` і tie-break, `untaggedWords`, видалення слова, ігнорування невідомих query-параметрів, `500 internal_error` при збої репозиторію, `404 not_found` для `PATCH`/`DELETE`/`PUT`/`POST`.

Під час реалізації кроків 1–2 перевірки пройшли успішно: `npm run lint`, `npm run typecheck`, `npm run test` (API: 174 тести), `npm run test:db` (42 тести з реальним Postgres) і `npm run build`.

## Файли та функції

| Файл | Функції / відповідальність |
| --- | --- |
| `apps/web/src/App.tsx` | `navigation` і `parseViewHash()` визначають активний вид; для `#stats` зараз рендериться `StatsPlaceholderPage` (без запиту до API). |
| `apps/web/src/lib/route.ts` | `views`, `navigation`, `parseViewHash()` — hash-навігація, зокрема `#stats`. |
| `apps/web/src/api.ts` | Спільний `request<T>()` і `ApiError`; функції для stats тут ще немає — `fetchStats()` з’явиться в кроках 3–6. |
| `apps/web/vite.config.ts` | `server.proxy` проксіює `/api` на Express у розробці. |
| `apps/api/src/server.ts` | `repository` об’єднує Postgres-репозиторії, зокрема `createPostgresStatsRepository(getPool)`; `startServer()` запускає міграції, seed і HTTP-сервер. |
| `apps/api/src/app.ts` | `createApp()` створює Express-застосунок, монтує `createStatsRouter(repository)` і додає `/api` 404 та `errorHandler`. |
| `apps/api/src/routes/stats.ts` | `createStatsRouter(repository)` — обробник `GET /stats`, який повертає `response.json(await repository.getStats())`. |
| `apps/api/src/repositories/types.ts` | `StatsGroup`, `LengthStatsGroup`, `TagStatsGroup`, `MostMissedWord`, `Stats`, `StatsRepository`; `Repository` розширює `StatsRepository`. |
| `apps/api/src/repositories/stats.ts` | `StatsTotals`, `toStatsGroup()`, `createPostgresStatsRepository(getPool)` і його `getStats()` з чотирма SQL-запитами. |
| `apps/api/src/errors.ts` | `AppError` і `errorHandler` — перетворюють неочікувані помилки на `500 internal_error`. |
| `apps/api/migrations/001_initial_schema.sql` | Таблиці `word_patterns` і `solve_attempts`, зовнішній ключ `pattern_id` із `ON DELETE CASCADE`. |
| `apps/api/src/test/fakeRepository.ts` | `createFakeRepository()` і його `getStats()`, `addAttemptTotals()`, `compareCodeUnits()` — in-memory реалізація для тестів. |
| `apps/api/src/repositories/stats.test.ts` | Unit-тести спільної функції округлення `toStatsGroup()`. |
| `apps/api/src/repositories/stats.db.test.ts` | Інтеграційні тести Postgres-репозиторію статистики через `useTestDatabase()`. |
| `apps/api/src/routes/stats.test.ts` | Supertest-тести маршруту `GET /api/stats` із fake-репозиторієм. |
| `apps/api/src/test/fakeRepository.test.ts` | Перевірки fake `getStats()` і відповідності контракту. |
| `apps/api/src/routes/patterns.test.ts` | Локальний `createFailingRepository()` отримав заглушку `getStats`, щоб відповідати розширеному інтерфейсу `Repository`. |
| `apps/api/src/test/db.ts` | `useTestDatabase()` — підготовка тестової БД для `*.db.test.ts`. |
| `docs/architecture/decisions.md` | Запис `2026-12-21 — Story 5 Stats implementation` із рішеннями про округлення, `COLLATE "C"`, чотири запити та порожні стани. |
