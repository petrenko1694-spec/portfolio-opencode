# Story 5, кроки 3–7: від кліку **Stats** у браузері до статистики з PostgreSQL

Цей документ продовжує `steps-1-2-backend-flow-uk.md` і описує актуальний шлях кроків 3–7 Story 5 «View stats»:

- **Кроки 3–4** — типи й `fetchStats()` у `apps/web/src/api.ts`, форматування чисел у `apps/web/src/lib/format.ts`, компонент `StatsChart`.
- **Кроки 5–6** — `StatsPage`: завантаження статистики, стани loading/error/empty, графіки, примітка про слова без Tag, Most-Missed Words і підключення сторінки в `App.tsx` замість заглушки.
- **Крок 7** — тести (React Testing Library, Supertest, real-Postgres, Playwright) та оновлення архітектурної документації.

Серверна частина з кроків 1–2 (`toStatsGroup()`, `createPostgresStatsRepository()`, `createStatsRouter()`) тут показана лише в тому обсязі, який потрібен, щоб простежити повний шлях запиту.

## Коротка схема

```text
Клік по посиланню Stats у шапці (href="#stats")
  -> змінюється location.hash, подія hashchange
  -> App.tsx: parseViewHash("#stats") -> activeView = 'stats'
  -> рендериться <StatsPage /> (замість Solver/Deck/Practice)
  -> useEffect у StatsPage -> fetchStats(controller.signal)
  -> api.ts: request<StatsResponse>('/api/stats', { signal })
  -> fetch('/api/stats')
       у розробці: Vite proxy -> Express (localhost:3001)
       у production: той самий origin Express
  -> app.ts: JSON-парсер (10 KB) -> createStatsRouter(repository)
  -> routes/stats.ts: router.get('/stats') -> repository.getStats()
  -> production: createPostgresStatsRepository(getPool).getStats()
       -> getPool() (ліниво)
       -> 4 послідовні SELECT із solve_attempts + word_patterns
       -> toStatsGroup() для кожної групи length/tag
       -> toISOString() для lastAttemptAt
       -> Stats { byLength, byTag, mostMissed, untaggedWords }
  -> response.json(stats) -> 200 (без обгортки)
  -> request<T>() парсить JSON -> fetchStats() повертає StatsResponse
  -> StatsPage: setStats(response), setLoading(false)
  -> StatsChart (бари + доступна таблиця), Most-Missed Words,
     примітка про слова без Tag
```

## 1. Клік по **Stats** і вибір виду

Навігація шапки — це звичайні посилання `<a href="#{view}">`, побудовані з масиву `navigation` у `apps/web/src/lib/route.ts`:

```ts
export const navigation: ReadonlyArray<{ view: ViewName; label: string }> = [
  { view: 'solver', label: 'Solver' },
  { view: 'deck', label: 'Deck' },
  { view: 'practice', label: 'Practice' },
  { view: 'stats', label: 'Stats' },
];
```

Клік по **Stats** нічого не надсилає на сервер — він лише змінює `window.location.hash` на `#stats`. `App` у `apps/web/src/App.tsx` підписаний на подію `hashchange`:

1. Обробник викликає `parseViewHash(window.location.hash)` із `lib/route.ts`. Функція відкидає `#`, перевіряє належність до `views` і для `#stats` повертає `'stats'` (невідомий hash перетворюється на `'solver'`).
2. `setActiveView('stats')` перемальовує `App`. У `main` остання гілка умовного рендеру відповідає за Stats: `activeView === 'stats'` показує `<StatsPage />`. Заглушки `StatsPlaceholderPage` більше немає.
3. Оскільки `<StatsPage />` умонтований лише поки активний вид Stats, перехід на інший вид **розмонтовує** його, а повторне відкриття Stats через шапку **монтує новий екземпляр**. Тому сторінка завжди завантажує свіжу статистику: кешу між відкриттями немає, і `GET /api/stats` викликається при кожному відкритті чи повторному відкритті виду.

## 2. `StatsPage` починає завантаження

`apps/web/src/views/StatsPage.tsx` зберігає весь стан локально:

- `stats: StatsResponse | null` — остання успішна відповідь;
- `loading: boolean` — початково `true`;
- `loadError: boolean` — початково `false`;
- `requestId = useRef(0)` — номер останнього запиту для відкидання пізніх відповідей;
- `controllerRef = useRef<AbortController | null>(null)` — контролер останнього запиту для скасування попереднього.

При монтуванні `useEffect` із порожнім масивом залежностей робить таке:

1. Скасовує попередній `AbortController`, якщо він ще був, і створює новий `controller`, зберігаючи його в `controllerRef`.
2. Збільшує `requestId.current` і запам’ятовує `currentRequestId`.
3. Викликає `fetchStats(controller.signal)`.
4. На успіх перевіряє, що запит не скасований і все ще актуальний (`!controller.signal.aborted && currentRequestId === requestId.current`), після чого виставляє `stats` і `loadError = false`.
5. На помилку з тими самими перевірками виставляє `loadError = true` (при цьому `stats` залишається `null`, тож старі числа не показуються).
6. У `finally` знімає `loading`, лише якщо запит не скасований і актуальний.

Функція очищення ефекту збільшує `requestId.current` і скасовує контролер. Це захищає від трьох ситуацій:

- **Пізня відповідь старого запиту** — якщо гравець натиснув **Retry** або відкрив stats повторно, у відповіді старого запиту `currentRequestId !== requestId.current`, тому вона ігнорується.
- **Відповідь після виходу з виду** — очищення скасовує `AbortController` і збільшує лічильник, тому `setStats`/`setLoadError`/`setLoading` не виконуються для розмонтованого компонента.
- **Суворий режим React (`StrictMode`)** — у розробці ефект монтується, очищується й монтується знову; перший запит скасовується, його відповідь ігнорується, а результат дає другий, актуальний.

Кнопка **Retry** у повідомленні про помилку викликає `loadStats()` — `useCallback` із тими самими перевірками. Його відмінність у тому, що перед новим запитом він одразу виставляє `loading = true`, `loadError = false` і `stats = null`, щоб під час повторної спроби показувався стан завантаження, а старі числа були приховані. Логіка fetch частково повторюється в ефекті та в `loadStats`, бо виклик `loadStats()` із тіла `useEffect` вимагав би синхронного `setLoading` в ефекті, що забороняє правило ESLint `react-hooks/set-state-in-effect`; обидві гілки використовують однакові перевірки `aborted` і `requestId`.

Поки `loading === true`, `StatsPage` показує `StatusMessage` із текстом `Loading stats…` (типово `role="status"`), а графіків, таблиць і Most-Missed немає.

## 3. Запит із фронтенду: `fetchStats()` та `request<T>()`

`apps/web/src/api.ts` містить вручну продубльовані типи відповіді:

- `StatsGroup` — `{ attempts, solved, accuracy, averageSolveTimeMs }`;
- `LengthStatsGroup extends StatsGroup` — додає `length`;
- `TagStatsGroup extends StatsGroup` — додає `tag`;
- `MostMissedWord` — `{ patternId, word, unsolvedCount, lastAttemptAt }`;
- `StatsResponse` — `{ byLength, byTag, mostMissed, untaggedWords }`.

Функція-ендпоінт:

```ts
export function fetchStats(signal?: AbortSignal): Promise<StatsResponse> {
  return request<StatsResponse>('/api/stats', { signal });
}
```

Спільний хелпер `request<T>(url, init)`:

1. Викликає `fetch(url, init)` — для stats це `GET /api/stats` із переданим `AbortSignal`.
2. Для статусу не `204` намагається прочитати `response.json()`; для `/api/stats` це завжди JSON-об’єкт.
3. Якщо `!response.ok`, читає `{ error: { code, message } }` і кидає `ApiError` із `status`, `code` та `message`. Сторінка ловить будь-яку помилку й показує `Could not load stats.` із **Retry**.
4. Якщо відповідь успішна, повертає розібраний об’єкт як `T`.

Відносний URL `/api/stats` працює в обох режимах:

- **Розробка:** `apps/web/vite.config.ts` має `server.proxy['/api'] = http://localhost:${apiPort}` (типово 3001). Браузер звертається до Vite на `localhost:5173`, а Vite пересилає запит до Express.
- **Production:** Express із `server.ts` віддає і зібраний фронтенд із `apps/web/dist`, і маршрути `/api` з одного origin, тому CORS не потрібен.

## 4. Express приймає `GET /api/stats`

У production `apps/api/src/server.ts` створює один об’єкт `repository`, що об’єднує Postgres-реалізації трьох наборів методів:

```ts
const repository: Repository = {
  ...createPostgresPatternsRepository(getPool, readStarterPack()),
  ...createPostgresAttemptsRepository(getPool),
  ...createPostgresStatsRepository(getPool),
};
```

і передає його в `createApp({ repository, dictionaryWords: readDictionaryWords() })`. `createPostgresStatsRepository(getPool)` отримує функцію `getPool`, а не готовий пул: пул створюється ліниво лише всередині методів, тому імпорт `server.ts` не потребує `DATABASE_URL` і не відкриває з’єднання.

`createApp()` в `apps/api/src/app.ts`:

1. Встановлює `express.json({ limit: '10kb', verify })` та middleware, що відхиляє порожні JSON-тіла на маршрутах `POST /api/patterns` і `POST /api/attempts`. `GET /api/stats` не має тіла, тому ці перевірки його не стосуються.
2. Монтує роутери під `/api`; stats — це `app.use('/api', createStatsRouter(repository))`.
3. Додає обробник `/api` 404 (`404 not_found` для невідомих маршрутів) та фінальний `errorHandler`.

`apps/api/src/routes/stats.ts`:

```ts
export function createStatsRouter(repository: Repository): Router {
  const router = Router();

  router.get('/stats', async (_request, response) => {
    response.json(await repository.getStats());
  });

  return router;
}
```

Особливості маршруту:

- Обробник не читає `request.query` і не перевіряє тіло: у запиті немає полів, а невідомі query-параметри ігноруються.
- Успішна відповідь — `200` із об’єктом `{ byLength, byTag, mostMissed, untaggedWords }` **без обгортки** під названим полем (як і `/api/version`, це визначений контрактом виняток).
- Якщо `repository.getStats()` кидає помилку, Express 5 автоматично передає відхилений проміс у `errorHandler`, який повертає `500 { error: { code: 'internal_error', message } }`.
- Інші методи (`POST`, `PATCH`, `PUT`, `DELETE`) на `/api/stats` не мають обробника й потрапляють до `/api` 404.

## 5. PostgreSQL: що саме читає `repository.getStats()`

`createPostgresStatsRepository(getPool)` у `apps/api/src/repositories/stats.ts` повертає об’єкт із методом `getStats()`. Він бере пул через `getPool()` і **послідовно** виконує чотири read-only `SELECT`-запити без транзакції. Дані читаються з двох таблиць міграції `apps/api/migrations/001_initial_schema.sql`: `word_patterns` (збережені `WordPattern`) і `solve_attempts` (записані `SolveAttempt` із зовнішнім ключем `pattern_id → word_patterns(id) ON DELETE CASCADE`).

### 1) `byLength`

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

- Довжина обчислюється з `p.word`, окремої колонки довжини немає.
- `attempts` — кількість спроб у групі, `solved` — кількість правильних, `solved_time_sum` — сума часу лише правильних спроб (`COALESCE(..., 0)` прикриває випадок без правильних).
- Групи без спроб не потрапляють у результат, бо запит починається з `solve_attempts`.
- Сортування — за довжиною за зростанням.

### 2) `byTag`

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

- `WHERE p.tag IS NOT NULL` виключає слова без Tag із цього графіка; у `byLength` вони й далі враховуються.
- `ORDER BY p.tag COLLATE "C" ASC` дає детермінований порядок за кодовими одиницями, незалежний від локалі бази (наприклад, `a-b < ab < b`).

### 3) `mostMissed`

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

- `HAVING ... > 0` залишає лише слова з хоча б однією неправильною спробою.
- `last_attempt_at = MAX(a.created_at)` — час останньої спроби будь-якого результату (і правильної, і неправильної).
- Порядок: `unsolved_count` за спаданням, далі `last_attempt_at` за спаданням, далі `pattern_id` за зростанням; `LIMIT 10`.

### 4) `untaggedWords`

```sql
SELECT COUNT(*)::int AS untagged_words
FROM word_patterns
WHERE tag IS NULL
```

Рахує всі збережені `WordPattern` без Tag, незалежно від наявності спроб.

### Маппінг і спільне округлення

Кожен рядок груп перетворюється з `snake_case` у `camelCase` і проходить через `toStatsGroup()` із того самого файлу:

```ts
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

- `accuracy` — частка правильних спроб, округлена до трьох знаків (`Math.round((solved * 1000) / attempts) / 1000`).
- `averageSolveTimeMs` — середнє `solveTimeMs` лише за правильними спробами, округлене до цілого; `null`, якщо правильних спроб немає.
- `solved_time_sum` приходить із Postgres як `bigint`-рядок, тому передається через `Number(row.solved_time_sum)`.
- `mostMissed` мапить `pattern_id → patternId`, `unsolved_count → unsolvedCount`, а `Date` із `MAX(a.created_at)` — у UTC ISO 8601 через `row.last_attempt_at.toISOString()`.
- Повертається `Stats`: `{ byLength, byTag, mostMissed, untaggedWords }`, який `response.json()` серіалізує в JSON.

Статистика обчислюється наживо з поточних рядків; окремої таблиці статистики чи materialized view немає. Після каскадного видалення `WordPattern` його `SolveAttempt` зникають, і наступний `GET /api/stats` їх уже не враховує.

У тестах замість Postgres використовується `createFakeRepository()` із `apps/api/src/test/fakeRepository.ts`. Його `getStats()` будує ту саму відповідь у пам’яті: зіставляє спроби зі словами через `Map`, накопичує `attempts`/`solved`/`solvedTimeSumMs`, сортує Tag через `compareCodeUnits()` (порівняння `<`/`>`), передає групи в ту саму `toStatsGroup()`, сортує `mostMissed` за тими самими правилами й рахує `untaggedWords` як кількість слів із `tag === null`. Завдяки спільній `toStatsGroup()` округлення fake і Postgres не можуть розійтися.

## 6. Відповідь повертається в `StatsPage` і рендериться

Коли `request<StatsResponse>()` отримав `200 { byLength, byTag, mostMissed, untaggedWords }`, ефект (або `loadStats()` після **Retry**) перевіряє актуальність запиту, виставляє `stats` і знімає `loading`. Далі `StatsPage` формує два масиви рядків для графіків:

- `lengthRows` — з `stats.byLength`, де `key: group.length`, `label: String(group.length)`;
- `tagRows` — з `stats.byTag`, де `key: group.tag`, `label: group.tag`.

Обидва зберігають `attempts`, `solved`, `accuracy`, `averageSolveTimeMs`.

Далі умовний рендер:

- **Помилка (`loadError`):** `StatusMessage` із `role="alert"`, текстом `Could not load stats.` і кнопкою **Retry**, що викликає `loadStats()`. `stats` при цьому `null`, тому старі числа й графіки не показуються.
- **Завантаження (`loading`):** `StatusMessage` із текстом `Loading stats…` (`role="status"`).
- **Порожньо (`!loading && !loadError && stats.byLength.length === 0`):** лише `StatusMessage` із текстом `No attempts yet. Run a Practice Drill to see stats.`. Жодних графіків, Most-Missed чи примітки про Tag немає.
- **Є спроби (`stats.byLength.length > 0`):** три картки-секції.

### Картка «Accuracy by word length»

`<h2>Accuracy by word length</h2>` і `<StatsChart labelHeader="Length" caption="Accuracy and average solve time by word length" rows={lengthRows} />`. Групи зі спробами завжди є, бо порожні групи відсікає SQL (і fake).

### Картка «Accuracy by Tag»

`<h2>Accuracy by Tag</h2>`. Якщо `tagRows.length > 0`, рендериться `<StatsChart labelHeader="Tag" caption="Accuracy and average solve time by Tag" rows={tagRows} />`. Якщо `tagRows` порожній (усі слова без Tag), графіка немає. Окремо, якщо `stats.untaggedWords > 0`, показується нейтральне `StatusMessage` (`role="status"`) із текстом `Words without a Tag are not included in the Tag chart.` — воно не залежить від того, чи є взагалі Tag-групи, і не показується в порожньому стані без спроб.

### Картка «Most-Missed Words»

`<h2>Most-Missed Words</h2>`. Якщо `stats.mostMissed.length === 0`, показується `StatusMessage` із текстом `No missed words yet.`. Інакше рендериться список `<ul>`: для кожного запису — `word`, текст `Unsolved: <unsolvedCount>` і `<time dateTime={entry.lastAttemptAt}>{entry.lastAttemptAt}</time>`. Час виводиться **дослівно** як UTC ISO 8601 із відповіді API, без конвертації в локальний час.

### `StatsChart`: бари й доступна таблиця

`apps/web/src/components/StatsChart.tsx` для кожного рядка показує:

- візуальний список `<ul aria-hidden="true">`: підпис (`label`), смугу з шириною `width: ${wholePercent(row.accuracy)}%` і текст праворуч від смуги — `formatPercent(row.accuracy)`, роздільник `·` (`aria-hidden`) і `formatSeconds(row.averageSolveTimeMs)`;
- видиму доступну `<table>` із `<caption>{caption}</caption>`, заголовками колонок (`Length`/`Tag`, `Attempts`, `Solved`, `Accuracy`, `Average solve time`) і рядками, де назва групи — `<th scope="row">`, а значення — комірки `<td>`: `attempts`, `solved`, `formatPercent(accuracy)`, `formatSeconds(averageSolveTimeMs)`.

Оскільки візуальні смуги сховані від екранних читачів (`aria-hidden="true"`), ті самі значення доступні через таблицю.

Форматування живе в `apps/web/src/lib/format.ts`:

```ts
export function wholePercent(accuracy: number): number {
  return Math.round(accuracy * 100 + 1e-9);
}

export function formatPercent(accuracy: number): string {
  return `${wholePercent(accuracy)}%`;
}

export function formatSeconds(ms: number | null): string {
  return ms === null ? '—' : `${(ms / 1000).toFixed(1)} s`;
}
```

- `wholePercent()` перетворює `accuracy` у ціле відсоткове значення й додає `1e-9`, щоб межі на кшталт `0.145` (`0.145 * 100 === 14.499999999999998`) округлювалися вгору до `15%`, а не вниз до `14%`; ту саму функцію використовує і текст, і ширина смуги, тому вони завжди узгоджені.
- `formatSeconds(null)` дає `—` (коли в групі немає правильних спроб), інакше — секунди з одним знаком після коми та суфіксом ` s` (наприклад, `2.4 s`).

Після виходу з виду `StatsPage` розмонтовується, його ефект очищення скасовує незавершений запит, а локальний стан зникає. Повторне відкриття Stats через шапку створює новий екземпляр `StatsPage`, який знову виконує `GET /api/stats`; дані не кешуються між перемиканнями видів.

## 7. Тести й документація

- `apps/web/src/lib/format.test.ts` — `formatPercent()` (цілі відсотки, `100%`, `0%`, межі `0.145 → 15%`, `0.285 → 29%`, `0.565 → 57%`, `0.575 → 58%`), `wholePercent()`, `formatSeconds()` (`null → —`, `2400 → 2.4 s`).
- `apps/web/src/components/StatsChart.test.tsx` — `role="list"` прихований від доступності, видима таблиця з тими самими значеннями, узгодженість тексту й ширини смуги на межах, `—` для `null`.
- `apps/web/src/views/StatsPage.test.tsx` — початковий `Loading stats…`, графіки/таблиці, примітка про слова без Tag, Most-Missed із `Unsolved: N` і дослівним UTC-часом, порожній стан без графіків і примітки, `No missed words yet.`, помилка з `Could not load stats.` і **Retry**, приховування старих чисел під час retry, ігнорування пізньої відповіді старого запиту.
- `apps/web/src/App.test.tsx` — Stats рендериться за `#stats`; повторне відкриття Stats через навігацію знову викликає `GET /api/stats` (без кешу).
- `apps/web/src/api.test.ts` — `fetchStats()` формує `GET /api/stats` і повертає розібраний `StatsResponse`.
- `apps/api/src/repositories/stats.test.ts` — unit-тести `toStatsGroup()`.
- `apps/api/src/routes/stats.test.ts` — Supertest-тести `GET /api/stats` через `createApp()` і fake-репозиторій: порожній результат, групування/порядок/округлення, `mostMissed`, `untaggedWords`, видалення слова, ігнорування невідомих query, `500 internal_error`, 404 для інших методів.
- `apps/api/src/test/fakeRepository.test.ts` — fake `getStats()` і його збіг із контрактом.
- `apps/api/src/repositories/stats.db.test.ts` — інтеграційні тести з реальним Postgres (`TEST_DATABASE_URL`): порожня БД, групування й округлення, `COLLATE "C"`, `null` середнє, `mostMissed` із tie-break і лімітом, `untaggedWords`, каскадне видалення.
- `e2e/stats.spec.ts` — Playwright: перехід на Stats, наявність графіків/таблиць, примітки про Tag і Most-Missed, повторний запит при поверненні на Stats, а також сценарій без спроб; тест зберігає й відновлює колоду через API, щоб не залишати зміни в тестовій БД.
- Оновлена документація: `docs/architecture/README.md`, `backend.md`, `data-model.md`, `frontend.md`, `decisions.md` (запис `2026-12-21 — Story 5 Stats implementation` і примітка про перегляд рішення `2026-12-10 — Stats definitions`).

Під час реалізації кроків 3–7 перевірки пройшли успішно: `npm run lint`, `npm run typecheck`, `npm run test` (web: 92 тести, API: 174 тести), `npm run build`, `npm run test:db` (реальний Postgres) і `npm run test:e2e` (6 тестів Playwright).

## Файли та функції

| Файл | Функції / відповідальність |
| --- | --- |
| `apps/web/src/lib/route.ts` | `views`, `navigation`, `parseViewHash()` — перетворює hash `#stats` на `'stats'`. |
| `apps/web/src/App.tsx` | `App` слухає `hashchange`, оновлює `activeView` і для Stats рендерить `<StatsPage />`. |
| `apps/web/src/api.ts` | Типи `StatsGroup`, `LengthStatsGroup`, `TagStatsGroup`, `MostMissedWord`, `StatsResponse`; `fetchStats(signal?)`; спільний `request<T>()` і `ApiError`. |
| `apps/web/src/lib/format.ts` | `wholePercent()`, `formatPercent()`, `formatSeconds()` — цілі відсотки, округлення без float-похибки, `—` для `null`. |
| `apps/web/src/lib/format.test.ts` | Unit-тести форматування, зокрема межі на кшталт `0.145 → 15%`. |
| `apps/web/src/components/StatsChart.tsx` | `StatsChart` і тип `StatsChartRow`: прихований `aria-hidden` список смуг і доступна таблиця з тими самими даними. |
| `apps/web/src/components/StatsChart.test.tsx` | Тести доступності, значень і ширини смуг. |
| `apps/web/src/views/StatsPage.tsx` | `StatsPage`: `useEffect` + `loadStats()` із `AbortController`/`requestId`, стан loading/error/empty, три секції, примітки, Most-Missed, **Retry**. |
| `apps/web/src/views/StatsPage.test.tsx` | React Testing Library тести станів, retry і застарілих відповідей. |
| `apps/web/src/App.test.tsx` | Тести hash-навігації Stats і повторного запиту при повторному відкритті. |
| `apps/web/src/api.test.ts` | Тести `fetchStats()` і формування `GET /api/stats`. |
| `apps/api/src/server.ts` | `repository` із `createPostgresStatsRepository(getPool)`; `createApp(...)`; `startServer()` виконує міграції/seed і слухає порт. |
| `apps/api/src/app.ts` | `createApp()`: JSON-парсер 10 KB, монтування `createStatsRouter(repository)`, `/api` 404, `errorHandler`. |
| `apps/api/src/routes/stats.ts` | `createStatsRouter(repository)` — `GET /stats` повертає `response.json(await repository.getStats())`. |
| `apps/api/src/repositories/types.ts` | `StatsGroup`, `LengthStatsGroup`, `TagStatsGroup`, `MostMissedWord`, `Stats`, `StatsRepository`; `Repository`. |
| `apps/api/src/repositories/stats.ts` | `StatsTotals`, `toStatsGroup()` (спільне округлення), `createPostgresStatsRepository(getPool)` із чотирма SELECT-запитами. |
| `apps/api/src/test/fakeRepository.ts` | `createFakeRepository().getStats()`, `addAttemptTotals()`, `compareCodeUnits()` — in-memory реалізація для тестів. |
| `apps/api/src/repositories/stats.test.ts` | Unit-тести `toStatsGroup()`. |
| `apps/api/src/repositories/stats.db.test.ts` | Real-Postgres інтеграційні тести репозиторію статистики. |
| `apps/api/src/routes/stats.test.ts` | Supertest-тести `GET /api/stats`. |
| `apps/api/src/test/fakeRepository.test.ts` | Тести fake-репозиторію, зокрема `getStats()`. |
| `e2e/stats.spec.ts` | Playwright-сценарії Stats із збереженням/відновленням колоди. |
| `docs/architecture/decisions.md` | Рішення Story 5 про shared rounding, ASCII Tag order, чотири запити, стан Stats і час UTC. |
| `apps/api/migrations/001_initial_schema.sql` | Таблиці `word_patterns` і `solve_attempts` (джерела даних для статистики). |
