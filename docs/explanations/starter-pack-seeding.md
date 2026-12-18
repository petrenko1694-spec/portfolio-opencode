# Як працює «Start with the seed» (крок 6.2)

## Головне

У цій фічі **немає кліку в браузері**, який запускає сід. `Starter Pack` завантажується на сервері:

- під час старту API — до того, як Express почне слухати порт;
- або вручну через `npm run db:seed`.

Браузер відкриває React-застосунок; Solver робить `GET /api/patterns`, щоб позначати результати пошуку, але окремого Deck View зі списком керування словами ще немає. `GET /api/version` теж доступний, але він не читає `word_patterns`. На момент відкриття Solver сід уже виконаний, якщо база була свіжою.

Свіжа база — це база **без маркера** `app_meta.starter_pack_seeded`, а не база з порожніми таблицями. Повторний запуск сіда нічого не дублює.

## Дві точки входу

### 1. Старт API

```text
npm run dev
  └─ npm run dev -w apps/api
       └─ node --env-file-if-exists=../../.env --watch src/server.ts
            └─ import.meta.main === true
                 └─ startServer()
```

`startServer()` у `apps/api/src/server.ts`:

1. Викликає `getPool()` з `apps/api/src/db/pool.ts`.
   - `getPool()` перевіряє `process.env.DATABASE_URL`.
   - Якщо змінної немає — кидає `DATABASE_URL is required.`.
   - Якщо є — `createPool()` створює `pg.Pool`.
2. Викликає `initializeDatabase(getPool())` з `apps/api/src/db/seed.ts`.
3. Тільки після успішного завершення сіда запускає `app.listen(port)`.
4. У продакшені (`npm start` → `node dist/server.js`) додатково викликає `serveFrontend(app, webDist)`, щоб Express віддавав `apps/web/dist`.

Якщо `DATABASE_URL` відсутній або міграція/сід падає, `startServer()` пише безпечне повідомлення через `safeErrorMessage()`, ставить `process.exitCode = 1`, закриває пул через `closePool()` і **не починає слухати порт**.

### 2. Ручний запуск

```text
npm run db:seed
  └─ node --env-file-if-exists=.env apps/api/src/scripts/seed.ts
       └─ main()
            ├─ initializeDatabase(getPool())
            ├─ formatSeedResult(result)
            ├─ console.log(...)
            └─ closePool()
```

`apps/api/src/scripts/seed.ts` — це CLI-обгортка. Вона не містить окремої логіки сіда, а викликає той самий `initializeDatabase()`, що й старт сервера.

Точні повідомлення:

- після вставки: `Starter Pack seeded: N patterns.`;
- якщо маркер уже є: `Starter Pack already seeded: skipped.`.

`N` — це кількість рядків, які реально вставилися. Для поточного `data/seed.json` це 15. В обох випадках команда завершується з кодом 0. При помилці — код 1, а повідомлення не містить рядка підключення до бази.

## Що робить `initializeDatabase()`

Файл: `apps/api/src/db/seed.ts`.

```ts
export async function initializeDatabase(
  pool: Pool,
  entries?: readonly StarterPackWord[],
): Promise<SeedResult> {
  await applyMigrations(pool);
  return seedStarterPack(pool, entries ?? readStarterPack());
}
```

Порядок важливий: **спочатку міграції, потім сід**. Тому `npm run db:seed` працює навіть одразу після `npm run db:reset`, коли таблиць ще немає.

### Крок 1 — `applyMigrations()`

Файл: `apps/api/src/db/migrate.ts`.

Функція `applyMigrations(pool)`:

1. Створює службову таблицю, якщо її немає:

   ```sql
   CREATE TABLE IF NOT EXISTS schema_migrations (
     version text PRIMARY KEY,
     applied_at timestamptz NOT NULL DEFAULT now()
   );
   ```

2. Знаходить теку міграцій через `new URL('../../migrations/', import.meta.url)`. Це працює і з `src/db`, і з `dist/db`.
3. Читає всі `.sql`-файли, сортує їх за назвою.
4. Для кожної міграції, якої ще немає в `schema_migrations`:
   - читає SQL-файл;
   - відкриває транзакцію `BEGIN`;
   - виконує SQL;
   - додає версію у `schema_migrations`;
   - робить `COMMIT`.
5. При помилці робить `ROLLBACK` і прокидає помилку далі.

Початкова міграція — `apps/api/migrations/001_initial_schema.sql`. Вона створює:

- `word_patterns` — збережені слова;
- `solve_attempts` — спроби проходження drill;
- `app_meta` — таблицю маркерів;
- індекс `solve_attempts_pattern_id_idx`.

У `word_patterns`:

- `id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY`;
- `word text NOT NULL UNIQUE`;
- `clue_note text`;
- `tag text`;
- `created_at timestamptz NOT NULL DEFAULT now()`.

У `solve_attempts`:

- `id` — первинний ключ;
- `attempt_id text NOT NULL UNIQUE`;
- `pattern_id integer NOT NULL REFERENCES word_patterns(id) ON DELETE CASCADE`;
- `solved boolean NOT NULL`;
- `solve_time_ms integer NOT NULL`;
- `mode text NOT NULL`;
- `prompt text NOT NULL`;
- `created_at timestamptz NOT NULL DEFAULT now()`.

`app_meta` має лише одну колонку: `key text PRIMARY KEY`. Маркер сіда — рядок `starter_pack_seeded`.

### Крок 2 — `readStarterPack()`

Файл: `apps/api/src/db/starterPack.ts`.

Функції:

- `readStarterPack()` — читає файл і передає його в `parseStarterPack()`;
- `parseStarterPack(contents)` — перевіряє форму JSON і перетворює записи.

Шлях до файлу:

```ts
new URL('../../../../data/seed.json', import.meta.url)
```

Він веде до `data/seed.json` у корені репозиторію як із `src/db`, так і з `dist/db`.

Парсер бере тільки `deck.words` і для кожного запису повертає:

```ts
{
  word: string;        // trim + uppercase
  clueNote: string | null; // trim; порожнє → null
  tag: string | null;  // trim + lowercase; порожнє → null
}
```

Ігноруються:

- `deck.name` і `deck.description`;
- `attempts` у кожного слова;
- `createdAt`;
- клієнтські `id` та `length`.

Тобто зразкові спроби з `data/seed.json` **не** потрапляють у `solve_attempts`. Сід створює лише `WordPattern`-рядки.

### Крок 3 — `seedStarterPack()`

Файл: `apps/api/src/db/seed.ts`.

Функція `seedStarterPack(pool, entries)` виконує все в одній транзакції:

1. Бере клієнта з пулу: `pool.connect()`.
2. Відкриває транзакцію: `BEGIN`.
3. Намагається «зайняти» маркер:

   ```sql
   INSERT INTO app_meta (key) VALUES ($1)
   ON CONFLICT (key) DO NOTHING
   RETURNING key
   ```

   де `$1` — `starter_pack_seeded`.

4. Якщо `RETURNING` не повернув жодного рядка, значить маркер уже є:
   - робить `COMMIT`;
   - повертає `{ seeded: false }`;
   - жодного слова не вставляє.

5. Якщо маркер вдалося зайняти, проходить по `entries` **у порядку файлу** і для кожного слова виконує:

   ```sql
   INSERT INTO word_patterns (word, clue_note, tag)
   VALUES ($1, $2, $3)
   ON CONFLICT (word) DO NOTHING
   RETURNING id
   ```

   `ON CONFLICT (word) DO NOTHING` захищає від дублювання слів. `inserted` збільшується лише тоді, коли `RETURNING` реально повернув рядок.

6. Робить `COMMIT` і повертає `{ seeded: true, inserted }`.
7. Якщо на будь-якому кроці сталася помилка — `ROLLBACK`, і транзакція не залишає ні слів, ні маркера.

Саме тому:

- повторний запуск повертає `{ seeded: false }`;
- видалення всіх `word_patterns` не очищає `app_meta`, тому сід не спрацьовує знову;
- два конкуруючі сіди не створять дублікатів: маркер займає лише один, а `ON CONFLICT` захищає слова.

## Що відбувається в браузері

Браузер не запускає сід. Ось фактичний шлях після відкриття сторінки:

```text
Браузер
  └─ http://localhost:5173
       └─ apps/web/src/main.tsx
            └─ <App /> з apps/web/src/App.tsx
                 └─ useEffect()
                      └─ fetchVersion() з apps/web/src/api.ts
                           └─ fetch('/api/version')
                                └─ Vite proxy з apps/web/vite.config.ts
                                     └─ http://localhost:3001/api/version
                                          └─ Express: middleware з createApp() у apps/api/src/app.ts
                                               └─ versionRouter.get('/version') у apps/api/src/routes/version.ts
                                                    └─ packageInfo з apps/api/package.json
```

Далі `App.tsx` показує статус:

```text
Connected to api v0.1.0
```

Важливо:

- це відбувається при завантаженні сторінки, а не після кліку;
- `/api/version` не звертається до Postgres і не читає `word_patterns`;
- на момент запиту сід уже завершився, бо `startServer()` викликав `initializeDatabase()` **до** `app.listen()`;
- у браузері немає екрана, який показує засіяні слова, бо `/api/patterns` і Deck View ще не реалізовані.

У поточному `e2e/solver.spec.ts` Playwright перевіряє, що Starter Pack уже присутній: пошук `SLATE` позначає його як `Saved`; далі тест зберігає `ABLE` і перевіряє його після перезавантаження сторінки.

## Як перевірити, що дані справді в базі

Найпростіше — SQL-запитом:

```sql
SELECT id, word, clue_note, tag, created_at
FROM word_patterns
ORDER BY id;
```

Після свіжого сіда там буде 15 рядків із `data/seed.json`. У `solve_attempts` буде 0 рядків, бо зразкові `attempts` ігноруються.

## `db:reset`, `test:db` і `test:e2e`

### `npm run db:reset`

Файл: `apps/api/src/scripts/reset.ts`, функція `main()`.

- Читає **тільки** `TEST_DATABASE_URL`.
- Не використовує `DATABASE_URL`.
- Виконує:

  ```sql
  DROP TABLE IF EXISTS solve_attempts, word_patterns, app_meta, schema_migrations CASCADE
  ```

- Після цього база порожня. Наступний старт API, `npm run db:seed` або тестовий хелпер знову застосує міграції та сід.

### `npm run test:db`

- Використовує `apps/api/vitest.db.config.ts`.
- Запускає лише `src/**/*.db.test.ts` послідовно.
- Хелпер `useTestDatabase()` з `apps/api/src/test/db.ts`:
  - читає `TEST_DATABASE_URL`;
  - у `beforeAll` викликає `applyMigrations(pool)`;
  - у `beforeEach` очищає `solve_attempts`, `word_patterns`, `app_meta` через `TRUNCATE ... RESTART IDENTITY CASCADE`;
  - зберігає `schema_migrations`, щоб не застосовувати міграції перед кожним тестом;
  - у `afterAll` закриває пул.

Саме тому кожен тест бачить «свіжу» базу без маркера, але з уже застосованою схемою.

### `npm run test:e2e`

Скрипт у корені:

```text
npm run db:reset
  && node --env-file-if-exists=.env node_modules/@playwright/test/cli.js test
```

`playwright.config.ts`:

- вимагає `TEST_DATABASE_URL`;
- передає його API-серверу як `DATABASE_URL`;
- API не перевикористовує dev-сервер (`reuseExistingServer: false`); локально Vite може бути перевикористаний (`reuseExistingServer: !isCI`), у CI — ні;
- запускає E2E послідовно (`fullyParallel: false`, `workers: 1`), оскільки всі сценарії ділять тестову базу.

Після `db:reset` Playwright піднімає API, той виконує міграції та сід на тестовій базі, і лише потім відкривається браузер для сценарію Solver: пошук, Saved marker для Starter Pack `SLATE`, збереження `ABLE` та перевірка після reload.

## Файли та функції

| Файл | Роль |
| --- | --- |
| `data/seed.json` | Джерело Starter Pack: 15 слів, необов'язкові `clueNote`/`tag`, зразкові `attempts` ігноруються. |
| `apps/api/migrations/001_initial_schema.sql` | Створює `word_patterns`, `solve_attempts`, `app_meta` та індекс. |
| `apps/api/src/db/migrate.ts` | `applyMigrations()` — запускає SQL-міграції та веде `schema_migrations`. |
| `apps/api/src/db/starterPack.ts` | `readStarterPack()`, `parseStarterPack()`, `optionalText()` — читають і нормалізують `data/seed.json`. |
| `apps/api/src/db/seed.ts` | `STARTER_PACK_MARKER`, `seedStarterPack()`, `initializeDatabase()`, `formatSeedResult()`. |
| `apps/api/src/db/pool.ts` | `createPool()`, `getPool()`, `closePool()`, `safeErrorMessage()`. |
| `apps/api/src/server.ts` | `startServer()`, `app`, `serveFrontend()`. |
| `apps/api/src/app.ts` | `createApp()` — збирає Express, JSON-парсер, маршрути й обробник помилок. |
| `apps/api/src/routes/version.ts` | `versionRouter.get('/version')` — віддає `{ name, version }` із `apps/api/package.json`. |
| `apps/api/src/scripts/seed.ts` | `main()` для `npm run db:seed`. |
| `apps/api/src/scripts/reset.ts` | `main()` для `npm run db:reset`. |
| `apps/api/src/test/db.ts` | `getTestDatabaseUrl()`, `useTestDatabase()`, `TRUNCATE_APP_TABLES_SQL`. |
| `apps/api/vitest.config.ts` | Виключає `*.db.test.ts` зі звичайного `npm run test`. |
| `apps/api/vitest.db.config.ts` | Запускає лише `*.db.test.ts`, послідовно. |
| `apps/api/src/db/*.db.test.ts`, `apps/api/src/scripts/*.db.test.ts` | Перевіряють міграції, сід, rollback, CLI та reset на реальному Postgres. |
| `playwright.config.ts` | Вимагає `TEST_DATABASE_URL`, API завжди запускає окремо на тестовій БД; серіалізує сценарії, локально дозволяє перевикористати лише Vite. |
| `e2e/solver.spec.ts` | Перевіряє пошук, Starter Pack marker `SLATE`, збереження `ABLE` та його наявність після reload. |
| `apps/web/src/App.tsx` | `App()` — hash-навігація; за замовчуванням монтує Solver. |
| `apps/web/src/views/SolverPage.tsx` | Пошук і Save to Deck UI; завантажує Saved markers, виконує пошук і збереження через API-клієнт. |
| `apps/web/src/api.ts` | `request<T>()`, `searchWords()`, `fetchPatterns()`, `savePattern()` — HTTP-клієнт для відповідних API endpoint-ів. |
| `apps/web/vite.config.ts` | Проксіює `/api` на Express. |
| `package.json` | Кореневі скрипти `db:seed`, `db:reset`, `test:db`, `test:e2e`. |
| `apps/api/package.json` | Залежність `pg`; `dev` завантажує кореневий `.env`; `start` запускає `dist/server.js`. |

## Покроковий приклад для свіжої бази

1. `npm run db:seed`.
2. `--env-file-if-exists=.env` завантажує `DATABASE_URL`.
3. `getPool()` створює `pg.Pool`.
4. `initializeDatabase()` викликає `applyMigrations()`.
5. `applyMigrations()` створює `schema_migrations` і застосовує `001_initial_schema.sql`.
6. `readStarterPack()` читає `data/seed.json` і повертає 15 нормалізованих записів.
7. `seedStarterPack()` відкриває транзакцію.
8. Вставляється маркер `starter_pack_seeded`.
9. У `word_patterns` вставляються 15 слів; `solve_attempts` залишається порожньою.
10. `COMMIT`.
11. `formatSeedResult()` друкує `Starter Pack seeded: 15 patterns.`.
12. Другий запуск бачить маркер і друкує `Starter Pack already seeded: skipped.`.

Після цього можна відкрити браузер. Сторінка завантажиться, зробить `GET /api/version` і покаже версію API — але це не є доказом сіда. Дані вже лежать у Postgres, і перевірити їх можна SQL-запитом або тестами.

## Поточні обмеження

- У браузері ще немає Deck View, тому засіяні слова не відображаються; `/api/patterns` ще не реалізований.
- `parseStarterPack()` нормалізує значення, але не перевіряє повний формат `word`, `clueNote`, `tag` і унікальність слів у файлі. Це варто додати, щоб майбутні зміни `data/seed.json` не створювали невалідні рядки.
- `applyMigrations()` не серіалізує одночасний запуск двох процесів на свіжій базі; при одночасному старті можливий конфлікт застосування міграції.
- `db:reset` і Playwright покладаються на те, що `TEST_DATABASE_URL` дійсно вказує на окрему тестову базу; перевірки на рівність `TEST_DATABASE_URL` і `DATABASE_URL` немає.
