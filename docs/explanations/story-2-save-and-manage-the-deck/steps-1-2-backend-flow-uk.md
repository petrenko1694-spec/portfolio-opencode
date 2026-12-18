# Story 2: як працюють кроки 1–2 — збереження та керування колодою

Цей документ пояснює наявний шлях збереження слова, серверну основу видалення `WordPattern`, додану в кроках 1–2, і те, як кроки 3–4 підключили її до браузера.

## Межа кроків 1–2 та поточний стан

Збереження слова через Solver уже підключене до API та Postgres. Кроки 1–2 цього Story 2 додали серверну валідацію ID, метод видалення у репозиторії та поведінку тестового fake-репозиторію. **На завершення кроку 2** ці зміни ще не були підключені до браузера. Наступні кроки 3–4 додали маршрут `DELETE /api/patterns/:id`, клієнтський API-метод і Deck (View). Тепер кнопка Delete проходить увесь шлях до Postgres, описаний нижче.

Збереження описано окремо, оскільки цей шлях уже існував до роботи над кроками 1–2.

## Чинний шлях: натискання Save у Solver

### Від форми до HTTP-запиту

1. `apps/web/src/views/SolverPage.tsx` показує результати пошуку. Для незбереженого слова кнопка **Save to Deck** відкриває inline-форму з полями **Clue Note** та **Tag**.
2. Натискання **Save** або надсилання форми клавішею Enter викликає `handleSave()`.
3. `handleSave()` обрізає пробіли в полях. Порожні значення передаються як `null`, а слово береться з вибраного результату — змінити його у формі не можна.
4. Функція `savePattern()` у `apps/web/src/api.ts` надсилає `POST /api/patterns` із JSON тілом:

   ```json
   {"word":"SLATE","clueNote":"An anagram hub","tag":"anagram-family"}
   ```

5. У розробці Vite проксіює відносний `/api/...` запит від браузера до Express; налаштування проксі розташоване в `apps/web/vite.config.ts`. У production frontend і API працюють з одного origin.

### Від Express до Postgres

1. `apps/api/src/app.ts`, функція `createApp()`, встановлює `express.json({ limit: '10kb' })` та монтує роутер з `createPatternsRouter(repository)`.
2. Обробник `POST /patterns` у `apps/api/src/routes/patterns.ts` передає `request.body` до `validateNewPattern()` з `apps/api/src/validation.ts`.
3. `validateNewPattern()` спершу перевіряє структуру тіла:
   - `undefined`, `null`, масив або примітив дає `400 invalid_request`;
   - тіло без JSON Content-Type не парситься middleware, тому відсутній `request.body` також дає `400 invalid_request`;
   - порожній об’єкт `{}` є об’єктом, тому відсутнє поле `word` дає `400 invalid_word`.
4. Для звичайного об’єкта перевірка йде в порядку `word` → `clueNote` → `tag`. Валідатор нормалізує слово до великих літер, обрізає Clue Note, а Tag обрізає та переводить у нижній регістр. Невідомі поля, включно з клієнтським `length`, ігноруються.
5. Якщо валідація успішна, маршрут викликає `repository.createPattern(input)`. У production це реалізація `createPostgresPatternsRepository()` з `apps/api/src/repositories/patterns.ts`.
6. Метод `createPattern()` виконує параметризований `INSERT ... ON CONFLICT (word) DO NOTHING RETURNING ...` у таблицю `word_patterns`. Postgres генерує `id` і `created_at`; API обчислює похідний `length` із самого слова.
7. Створений рядок повертається як `201 { "pattern": ... }`. Якщо слово вже є, репозиторій повертає `null`, а маршрут відповідає `409 duplicate_word`.
8. Після `201` `handleSave()` додає слово до локального `savedWords`, закриває форму, показує `Saved to your deck.` і повертає фокус на контейнер результату. Після дубліката форма залишається відкритою, слово позначається `Saved`, а повторне збереження вимикається.

## Що додали кроки 1–2 для майбутнього видалення

### Перевірка ID

`validatePatternId(value)` у `apps/api/src/validation.ts` приймає лише рядок, що відповідає `/^[1-9]\d*$/`. Це відхиляє `0`, початкові нулі, знак, пробіли, десятковий формат і exponent notation. Валідатор повертає ID рядком, а не числом JavaScript, щоб великі значення не округлювалися через обмежену точність `number`.

`createPatternsRouter()` у `apps/api/src/routes/patterns.ts` тепер викликає цей валідатор для `request.params.id` перед зверненням до репозиторію. Некоректний формат повертає `400 invalid_request` і не змінює дані.

### Репозиторій та видалення даних

У `apps/api/src/repositories/types.ts` інтерфейс `Repository` тепер містить:

```ts
deletePattern(id: string): Promise<boolean>
```

Postgres-реалізація в `apps/api/src/repositories/patterns.ts`, метод `deletePattern()`, виконує:

```sql
DELETE FROM word_patterns WHERE id = $1 RETURNING id
```

Метод повертає `true`, якщо рядок видалено, і `false`, якщо відповідного ID немає. Якщо Postgres повідомляє про переповнення `int4` (`22003`), метод також повертає `false`: таке числове значення не може бути ID рядка в цій колонці. Інші помилки передаються до `errorHandler` з `apps/api/src/errors.ts` і повертаються як `500 internal_error`.

У схемі `apps/api/migrations/001_initial_schema.sql` зовнішній ключ `solve_attempts.pattern_id` має `ON DELETE CASCADE`. Тому видалення рядка `word_patterns` у Postgres також видаляє пов’язані `SolveAttempt`; окремий `DELETE` для спроб не потрібен.

Обробник `DELETE /patterns/:id` у `createPatternsRouter()` вже перевіряє `request.params.id` через `validatePatternId()`, викликає `repository.deletePattern(id)` і перетворює результат на HTTP-відповідь: некоректний формат → `400 invalid_request`, `true` → `204` без тіла, `false` → `404 pattern_not_found`. Неочікувані помилки проходять до спільного `errorHandler` і стають `500 internal_error`.

## Клік Delete у браузері: від Deck до Postgres

1. Посилання **Deck** у навігації `apps/web/src/App.tsx` змінює hash на `#deck`; `App` монтує `DeckPage` з `apps/web/src/views/DeckPage.tsx`.
2. Під час монтування `DeckPage` викликає `fetchPatterns()` з `apps/web/src/api.ts`. Запит `GET /api/patterns` проходить через Vite proxy у розробці, Express повертає збережені WordPatterns у newest-first порядку, а Deck показує рядки.
3. Натискання **Delete** у рядку вибирає `WordPattern` і відкриває нативний `<dialog>` з назвою `Delete <WORD>?` та попередженням про видалення спроб і статистики. **Cancel** закриває діалог без запиту.
4. Підтвердження викликає `confirmDelete()` у `DeckPage`; вона викликає `deletePattern(id)` з `apps/web/src/api.ts`. Цей метод надсилає `DELETE /api/patterns/<id>` через спільну `request<void>()`. Для `204` `request<T>()` не викликає `response.json()`, бо успішна відповідь не має тіла.
5. У `apps/api/src/app.ts` запит потрапляє до `createPatternsRouter()` у `apps/api/src/routes/patterns.ts`. Маршрут перевіряє ID через `validatePatternId()`, а потім викликає `repository.deletePattern(id)`.
6. Production репозиторій `createPostgresPatternsRepository()` у `apps/api/src/repositories/patterns.ts` виконує параметризований `DELETE ... RETURNING id`. Postgres видаляє WordPattern; зовнішній ключ `ON DELETE CASCADE` прибирає його SolveAttempt.
7. Якщо рядок видалений, API відповідає `204`; `DeckPage` прибирає рядок і переносить фокус на наступний рядок, попередній рядок (якщо видалено останній) або empty state. Якщо маршрут повертає `404 pattern_not_found`, Deck показує `That word is already gone.` і повторно завантажує колоду. Інші помилки показують `Could not delete the word.` і залишають рядок.

## Fake-репозиторій і перевірки

`apps/api/src/test/fakeRepository.ts` — in-memory fake для unit-тестів, а не production-сховище. Він:

- відхиляє дубль слова так само, як унікальне обмеження Postgres;
- сортує колоду за `createdAt` за спаданням, а за однакового часу — за `id` за спаданням;
- видаляє пов’язані тестові посилання на спроби, коли видаляє `WordPattern`.

Тестовий метод `listAttempts()` і `FakeAttemptReference` потрібні лише для перевірки каскаду в `apps/api/src/test/fakeRepository.test.ts`. Реальний SQL і каскад перевіряються в `apps/api/src/repositories/patterns.db.test.ts`.

Інші перевірки кроків 1–2 розміщені поруч із кодом: `validatePatternId()` тестується в `apps/api/src/validation.test.ts`; обробка не-об’єктних тіл та неправильного Content-Type для `POST` — у `apps/api/src/routes/patterns.test.ts`.

## Файли та функції

| Файл | Функції / відповідальність |
| --- | --- |
| `apps/web/src/views/SolverPage.tsx` | Чинний браузерний шлях збереження: `handleSave()` та обробка відповіді. |
| `apps/web/src/views/DeckPage.tsx` | Завантажує Deck, відкриває підтвердження, викликає видалення й керує фокусом після відповіді. |
| `apps/web/src/api.ts` | `savePattern()` і `deletePattern()` надсилають HTTP-запити; `request<T>()` обробляє JSON і не читає JSON у відповіді `204`. |
| `apps/web/vite.config.ts` | Проксі `/api` із Vite на Express у розробці. |
| `apps/api/src/app.ts` | `createApp()` встановлює JSON-парсер і монтує `createPatternsRouter()`. |
| `apps/api/src/routes/patterns.ts` | `createPatternsRouter()` обробляє `GET`, `POST` і `DELETE /patterns/:id`. |
| `apps/api/src/validation.ts` | `validateNewPattern()` перевіряє тіло збереження; `validatePatternId()` перевіряє ID перед видаленням. |
| `apps/api/src/repositories/types.ts` | Контракт `Repository`, включно з `deletePattern(id: string)`. |
| `apps/api/src/repositories/patterns.ts` | `createPostgresPatternsRepository()`: SQL для `createPattern()` і `deletePattern()`. |
| `apps/api/migrations/001_initial_schema.sql` | Зовнішній ключ із каскадним видаленням `SolveAttempt`. |
| `apps/api/src/test/fakeRepository.ts` | In-memory репозиторій для тестів: унікальність слова, порядок та тестове відтворення каскаду. |
| `apps/api/src/validation.test.ts` | Перевірки форматів ID для `validatePatternId()`. |
| `apps/api/src/repositories/patterns.db.test.ts` | Інтеграційні перевірки Postgres, зокрема каскаду й переповнення `int4`. |
