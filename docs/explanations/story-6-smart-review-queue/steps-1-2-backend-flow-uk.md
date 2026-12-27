# Story 6: як працює розумна черга повторень (Smart Review Queue) — від кліку в браузері до бази даних PostgreSQL

Цей документ пояснює наскрізну роботу функціональності **Story 6 «Smart Review Queue (due words and Box Levels)»**:
- Міграція бази даних та збереження полів Leitner-розкладу (`box_level`, `next_review_at`).
- Ініціалізація розкладу для нових, поповнених (top-up) та посіяних (seed) слів.
- Атомарне оновлення інтервалів повторення в транзакції запису спроби (`SolveAttempt`).
- Читання черги слів на повторення через `GET /api/drill/due`.
- Захист API від автоматичних відповідей Express на `OPTIONS` та `HEAD`.
- Зв'язок між поточними діями гравця в браузері та змінами в базі даних, а також реалізовані компоненти інтерфейсу: значок **Due Today** і перемикач режимів **Due Queue / Free Practice**.

---

## 1. Контекст і поточний стан: що вже працює

Story 6 повністю реалізована end-to-end (бекенд, база даних і фронтенд), інтегрована з існуючими сервісами та протестована.

1. **Що вже працює в браузері та на сервері прямо зараз:**
   - Коли гравець зберігає слово через **Save to Deck** у вікні **Solver (View)**, браузер надсилає `POST /api/patterns`. Сервер записує нове слово в таблицю `word_patterns` зі стартовим рівнем `box_level = 1` та `next_review_at = created_at` (слово стає готовим до повторення миттєво).
   - Коли гравець проходить **Practice Drill** і натискає **Submit answer** (або Enter), браузер відправляє результат через `POST /api/attempts`. Сервер у тій же самій транзакції зберігає спробу `solve_attempts` та **атомарно перераховує розклад повторення слова в таблиці `word_patterns`**: правильна відповідь підвищує рівень коробки (Box 1–5) і відкладає дату наступного повторення на 1, 3, 7, 14 або 30 днів; неправильна відповідь скидає слово в Box 1 з повторенням негайно.
   - Ендпоінт `GET /api/drill/due` повертає список слів, які вже час повторити (`next_review_at <= now()`), відсортованих за пріоритетом.

2. **Реалізований фронтенд Story 6:**
   - Значок у шапці сайту **Due Today: `<n>`** показує кількість слів, що потребують повторення сьогодні (`dueCount` з `GET /api/drill/due`). Він прихований до першої успішної відповіді, під час оновлення та у разі помилки, а оновлюється при завантаженні сторінки, зміні хеша (вкладки) та після кожного підтвердженого `POST /api/attempts`.
   - Перемикач режимів у Practice Drill: **Due Queue** (повторення черги за замовчуванням, коли є слова до повторення) та **Free Practice** (випадкові 5 слів з усієї колоди). Коли `dueCount = 0`, вибрано **Free Practice**, а **Due Queue** вимкнено.

---

## 2. Наскрізні сценарії: від кліку в браузері до даних у PostgreSQL

### Сценарій 1: Гравець відповідає на питання в Practice Drill (оновлення розкладу)

Цей потік демонструє, як клік у браузері призводить до атомарної модифікації двох таблиць у PostgreSQL.

```text
[Браузер: PracticeDrillPage]
  │ 1. Гравець вводить відповідь і натискає "Submit answer" (або клавішу Enter)
  │    Функція: submitAnswer(event) у PracticeDrillPage.tsx
  ▼
[Локальна валідація та формування payload]
  │ 2. calculateSolveTimeMs(startedAt, now()) обчислює тривалість (0–600000 мс)
  │ 3. normalizeAnswer(answer) перевіряє nepорожність відповіді
  │ 4. createAttemptInput(question, attemptId, answer, solveTimeMs)
  │    - генерує унікальний UUID (attemptId) через crypto.randomUUID()
  │    - порівнює відповідь зі словом і встановлює solved: boolean
  │ 5. Миттєво оновлюється локальний стан UI (role="status" показує "Correct." або "Incorrect...")
  ▼
[HTTP-запит до API]
  │ 6. saveAttempt(payload) у apps/web/src/api.ts
  │ 7. request<SaveAttemptResponse>('/api/attempts', { method: 'POST', body: payload })
  │ 8. fetch('/api/attempts')
  │    (у dev: Vite проксіює запит на localhost:3001; у prod: Express обробляє напряму)
  ▼
[Express-сервер: apps/api/src]
  │ 9. express.json({ limit: '10kb' }) парсить JSON-тіло
  │ 10. Маршрутизатор: createAttemptsRouter(repository) у routes/attempts.ts
  │ 11. Валідація: validateNewAttempt(request.body) у validation.ts
  │     - перевірка attemptId, patternId, solved, solveTimeMs, mode, prompt
  │ 12. Виклик репозиторію: repository.createAttempt(input)
  ▼
[PostgreSQL-репозиторій: repositories/attempts.ts]
  │ 13. Отримання клієнта з пулу: client = await pool.connect()
  │ 14. Початок транзакції: BEGIN
  │ 15. Advisory Lock на рівні транзакції за хешем attemptId:
  │     SELECT pg_advisory_xact_lock(hashtextextended('solve-attempt:' || $1, 0))
  │ 16. Перевірка ідемпотентності: SELECT з solve_attempts за attemptId
  │     (якщо спроба вже існує -> COMMIT і повернення 200 { attempt } без змін розкладу!)
  │ 17. Вставка спроби:
  │     INSERT INTO solve_attempts (...) VALUES (...) RETURNING ...
  │ 18. Атомарне оновлення розкладу в word_patterns у ТІЙ САМІЙ транзакції:
  │     UPDATE word_patterns
  │     SET box_level = CASE WHEN $1::boolean THEN LEAST(box_level + 1, 5) ELSE 1 END,
  │         next_review_at = CASE
  │           WHEN NOT $1::boolean THEN $2::timestamptz
  │           ELSE $2::timestamptz + CASE box_level
  │             WHEN 1 THEN interval '24 hours'
  │             WHEN 2 THEN interval '72 hours'
  │             WHEN 3 THEN interval '168 hours'
  │             WHEN 4 THEN interval '336 hours'
  │             ELSE interval '720 hours'
  │           END
  │         END
  │     WHERE id = $3
  │ 19. Завершення транзакції: COMMIT
  ▼
[Відповідь клієнту]
  │ 20. HTTP 201 Created із JSON-тілом { attempt: SolveAttempt }
  ▼
[Браузер: PracticeDrillPage]
    21. sendAttempt() переводить стан у submission.phase = 'confirmed'
    22. Активується кнопка "Next" (або відкривається підсумок після 5-го питання)
```

---

### Сценарій 2: Збереження знайденого слова в Solver (View)

Коли гравець шукає слово за маскою або літерами та зберігає його до своєї колоди:

```text
[Браузер: SolverPage.tsx]
  │ 1. Гравець знаходить слово (наприклад, "CRANE") і натискає "Save to Deck"
  │ 2. Заповнює форму (опціонально Clue Note і Tag) і натискає "Save"
  │ 3. savePattern({ word: 'CRANE', clueNote, tag }) у apps/web/src/api.ts
  ▼
[HTTP-запит: POST /api/patterns]
  ▼
[Express: routes/patterns.ts]
  │ 4. validateNewPattern(request.body) у validation.ts
  │ 5. repository.createPattern(input) у repositories/patterns.ts
  ▼
[PostgreSQL: repositories/patterns.ts]
  │ 6. SQL-запит з використанням CTE для синхронізації часу:
  │    WITH scheduled AS (SELECT now() AS at)
  │    INSERT INTO word_patterns (word, clue_note, tag, created_at, box_level, next_review_at)
  │    SELECT $1::text, $2::text, $3::text, scheduled.at, 1, scheduled.at
  │    FROM scheduled
  │    ON CONFLICT (word) DO NOTHING
  │    RETURNING id, word, clue_note, tag, created_at, box_level, next_review_at;
  ▼
[Результат у БД]
  Слово збережено: box_level = 1, next_review_at = created_at (готове до повторення відразу).
  HTTP 201 { pattern: WordPattern } повертається у браузер.
```

---

### Сценарій 3: Запит черги слів на повторення (`GET /api/drill/due`)

Цей ендпоінт забезпечує читання черги повторення за алгоритмом Лейтнера:

```text
[Клієнт або тест надсилає GET /api/drill/due]
  ▼
[Express: app.ts & routes/drill.ts]
  │ 1. Маршрутизатор createDrillRouter перехоплює GET /drill/due
  │ 2. Викликає repository.getDueQueue()
  ▼
[PostgreSQL: repositories/patterns.ts -> getDueQueue()]
  │ 3. Виконується один оптимізований SQL-запит:
  │    SELECT id, word, clue_note, tag, created_at, box_level, next_review_at,
  │           (COUNT(*) OVER())::int AS due_count
  │    FROM word_patterns
  │    WHERE next_review_at <= now()
  │    ORDER BY box_level ASC, next_review_at ASC, id ASC
  │    LIMIT 10;
  │
  │    Пояснення логіки SQL:
  │    - WHERE next_review_at <= now() — відбирає лише ті слова, термін яких настав або минув.
  │    - ORDER BY:
  │        1) box_level ASC: спочатку слова з нижчих рівнів (Box 1, потім Box 2 тощо).
  │        2) next_review_at ASC: слова, які довше очікують повторення (старіші дедлайни).
  │        3) id ASC: гарантує детермінований порядок у разі однакових часу та рівня.
  │    - COUNT(*) OVER(): віконна функція обчислює загальну кількість належних до повторення слів
  │      у базі ще ДО застосування LIMIT 10!
  │    - LIMIT 10: повертає щонайбільше 10 записів для поточної сесії.
  ▼
[Результат]
  HTTP 200 OK:
  {
    "patterns": [ ...до 10 об'єктів WordPattern... ],
    "dueCount": 15  // загальна кількість слів, готових до повторення (не обмежена 10)
  }
```

---

### Сценарій 4: Захист від непідтримуваних HTTP-методів (OPTIONS та HEAD)

Express за замовчуванням відповідає на `OPTIONS` статусом `200 OK` (у форматі `text/plain`), а на `HEAD` для зареєстрованих `GET`-маршрутів викликає `GET`-обробник і повертає `200` без тіла. Контракт нашого API вимагає, щоб будь-який непідтримуваний метод під префіксом `/api` повертав JSON-помилку `404 not_found`.

```text
[Клієнт надсилає OPTIONS /api/drill/due або HEAD /api/drill/due]
  ▼
[Express middleware у apps/api/src/app.ts]
  app.use('/api', (request, _response, next) => {
    if (request.method === 'OPTIONS' || request.method === 'HEAD') {
      next(
        new AppError(
          404,
          'not_found',
          `Route ${request.method} ${request.originalUrl} not found.`,
        ),
      );
      return;
    }
    next();
  });
  ▼
[Центральний обробник помилок errorHandler у apps/api/src/errors.ts]
  - Для OPTIONS: надсилає HTTP 404 із JSON-тілом:
    { "error": { "code": "not_found", "message": "Route OPTIONS /api/drill/due not found." } }
  - Для HEAD: встановлює HTTP 404, заголовок Content-Type: application/json,
    а саме тіло не передається згідно зі специфікацією HTTP для методу HEAD.
```

---

## 3. Таблиця інтервалів повторення (Leitner Schedule)

Коли нова спроба записується через `POST /api/attempts`, нові значення `box_level` та `next_review_at` обчислюються в базі за чіткими правилами:

| Результат спроби | Попередній `box_level` | Новий `box_level` | Зсув у годинах | Новий `next_review_at` |
|---|---|---|---|---|
| `solved: true` | 1 | 2 | +24 години (1 день) | `attempt.createdAt + 24 hours` |
| `solved: true` | 2 | 3 | +72 години (3 дні) | `attempt.createdAt + 72 hours` |
| `solved: true` | 3 | 4 | +168 годин (7 днів) | `attempt.createdAt + 168 hours` |
| `solved: true` | 4 | 5 | +336 годин (14 днів) | `attempt.createdAt + 336 hours` |
| `solved: true` | 5 | 5 | +720 годин (30 днів) | `attempt.createdAt + 720 hours` |
| `solved: false` | 1, 2, 3, 4, 5 | 1 | 0 годин (негайно) | `attempt.createdAt` (готове до повторення) |

**Чому використовуються точні інтервали в годинах (`interval '24 hours'`), а не календарні дні?**
Календарний день (`interval '1 day'`) залежить від часового поясу сесії PostgreSQL: під час переходу на літній час (Daylight Saving Time, DST) доба може тривати 23 або 25 годин. Використання фіксованих годин гарантує точну тривалість доби (рівно 86 400 000 мс) незалежно від таймзони сервера чи клієнта. Це підтверджено окремим тестом у `attempts.db.test.ts`.

---

## 4. Специфікація задіяних файлів і функцій

| Файл | Функція / Елемент | Призначення у Story 6 |
|---|---|---|
| `apps/api/migrations/002_review_schedule.sql` | SQL-скрипт міграції | Додає колонки `box_level` (NOT NULL, CHECK 1..5) та `next_review_at` (timestamptz NOT NULL), заповнюючи існуючі рядки значенням `created_at`. |
| `apps/api/src/db/migrate.ts` | `applyMigrations(pool)` | Застосовує нову міграцію `002_review_schedule.sql` під час старту застосунку або виконання тестів. |
| `apps/api/src/db/seed.ts` | `seedStarterPack(pool, entries)` | Заповнює початкові слова з `box_level = 1` та `next_review_at = now()`. |
| `apps/api/src/repositories/types.ts` | Інтерфейси `WordPattern`, `DueQueue`, `PatternsRepository` | Описує типи даних із новими полями розкладу та метод `getDueQueue()`. |
| `apps/api/src/repositories/patterns.ts` | `createPostgresPatternsRepository` | Реалізує `createPattern`, `topUpDeck` (початковий стан Box 1) та `getDueQueue()` (SQL-запит черги з віконною функцією `COUNT(*) OVER()`). |
| `apps/api/src/repositories/attempts.ts` | `createPostgresAttemptsRepository` / `createAttempt` | В єдиній транзакції з `pg_advisory_xact_lock` виконує вставку в `solve_attempts` та атомарний `UPDATE` полів розкладу в `word_patterns`. |
| `apps/api/src/routes/drill.ts` | `createDrillRouter` | Реєструє HTTP-маршрут `GET /api/drill/due`, викликає репозиторій і повертає `{ patterns, dueCount }`. |
| `apps/api/src/app.ts` | Middleware перевірки методів у `createApp` | Перехоплює непідтримувані методи `OPTIONS` та `HEAD` для `/api/*` і повертає `404 not_found`. |
| `apps/api/src/errors.ts` | `AppError`, `errorHandler` | Перетворює помилки на стандартну JSON-структуру `{ error: { code, message } }`. |
| `apps/api/src/test/fakeRepository.ts` | `createFakeRepository`, `applyAttemptSchedule` | Імітує базу даних у пам'яті для швидких unit- та Supertest-тестів, точно повторюючи поведінку PostgreSQL. |
| `apps/web/src/views/PracticeDrillPage.tsx` | `submitAnswer`, `sendAttempt` | Клієнтська логіка: відправляє спробу на сервер, отримує підтвердження та ініціює оновлення розкладу. |
| `apps/web/src/api.ts` | `saveAttempt`, `savePattern` | Клієнтські функції виклику API через `fetch` та обробка відповідей. |

---

## 5. Захист від гонок та граничні випадки (Edge Cases)

1. **Повторний `attemptId` (ідемпотентність):**
   Якщо клієнт двічі відправить той самий `attemptId` (наприклад, через збій мережі та Retry), сервер повертає `200 { attempt }`, а розклад слова в `word_patterns` залишається незмінним.
2. **Конкурентні різні спроби для одного слова:**
   Рядок слова в `word_patterns` блокується на рівні рядка під час виконання `UPDATE`. Кожне оновлення обчислює новий `box_level` на основі поточного значення у базі (`LEAST(box_level + 1, 5)`), що унеможливлює втрату оновлень (lost updates).
3. **Видалення слова під час сесії:**
   Якщо слово було видалено з колоди гравцем, спроба для нього повертає `404 pattern_not_found`, і жодних змін до розкладу не вноситься.
4. **Сортування черги при однакових датах:**
   Якщо кілька слів мають однаковий `box_level` та `next_review_at`, порядок стабілізується за первинним ключем `id ASC`. Це перевірено окремим тестом у `drill.db.test.ts`.
5. **Ігнорування клієнтських полів:**
   Якщо клієнт спробує надіслати власні `boxLevel` або `nextReviewAt` у тілі запиту, валідатор ігнорує їх; ці значення встановлюються виключно сервером.

---

## 6. Результати верифікації

Усі перевірки виконано успішно:
- `npm run lint` — код відповідає стандартам стилю ESLint без попереджень.
- `npm run typecheck` — повна типізація TypeScript без жодних помилок.
- `npm run test` — юніт-тести та Supertest пройшли (11 файлів / 126 тестів у веб-додатку, 15 файлів / 197 тестів в API).
- `npm run test:db` — інтеграційні тести з реальним PostgreSQL успішно перевірили міграцію, серіалізацію конкурентних міграцій, розрахунок інтервалів при переході через DST, ідемпотентність, транзакційну атомарність та порядок черги (8 файлів / 59 тестів).
- `npm run build` — збірка фронтенду й бекенду виконана без помилок.
- `npm run test:e2e` — end-to-end тести Playwright успішно пройдені (12 тестів, включно з `e2e/review-queue.spec.ts`, частковим top-up у Due Queue, видаленням слова під час питання та сценаріями Retry для помилок підготовки).
