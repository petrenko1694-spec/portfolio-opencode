# Як працюють кроки 2 і 3: від запиту браузера до даних на сервері

Цей документ пояснює бекенд, реалізований у кроках 2–3 плану:

- крок 2 — `GET /api/search` для пошуку DictionaryWord за Mask і/або Letter Pool;
- крок 3 — `GET /api/patterns` і `POST /api/patterns` для читання та збереження WordPattern.

## Важливо: кнопки Solver у браузері поки немає

На поточному етапі бекенд-маршрути вже працюють, але фронтенд ще не підключений до них. `apps/web/src/App.tsx` показує стартову сторінку та при завантаженні викликає лише `fetchVersion()` із `apps/web/src/api.ts`. У UI зараз немає форми Mask/Letter Pool, кнопки Search чи форми Save to Deck.

Тому «клік у браузері» нижче описує очікуваний клієнтський шлях, коли UI буде реалізований. Сьогодні ті самі HTTP-маршрути фактично викликаються тестами Supertest у `apps/api/src/routes/search.test.ts` і `apps/api/src/routes/patterns.test.ts` або іншим HTTP-клієнтом. Фронтенд-клієнт цих endpoint-ів ще належить додати.

## Спільна схема запиту

У режимі розробки майбутній UI надсилатиме відносні запити на кшталт `/api/search?...` і `/api/patterns`. Конфігурація `apps/web/vite.config.ts` проксуює всі `/api` запити з Vite (`localhost:5173`) до Express (`localhost:3001`). Браузеру не потрібен окремий CORS-доступ.

На сервері:

1. `apps/api/src/server.ts` створює екземпляр Express через `createApp(...)`.
2. `readDictionaryWords()` один раз завантажує словник у пам’ять.
3. `createPostgresPatternsRepository(getPool)` створює репозиторій із переданою функцією `getPool`, а не відкритим з’єднанням. Пул створюється ліниво лише тоді, коли метод репозиторію виконує SQL.
4. `startServer()` під час прямого запуску спершу викликає `initializeDatabase(getPool())`, а потім запускає HTTP-сервер. Імпорт `server.ts` у тесті не запускає сервер і не звертається до БД.
5. `apps/api/src/app.ts`, функція `createApp({ repository, dictionaryWords })`, налаштовує JSON-парсер з межею `10kb`, монтує роутери та додає обробник помилок наприкінці.

## Крок 2: пошук DictionaryWord

### Шлях запиту

Коли майбутній Solver отримає дію Search, клієнт має сформувати приблизно такий запит:

```http
GET /api/search?mask=_%20A%20_%20_%20T
```

Або для Letter Pool:

```http
GET /api/search?letters=A%20E%20P%20L%20T
```

Це не POST: дані пошуку передаються query-параметрами `mask` і `letters`. Зараз цей HTTP-запит у браузері ще не формується, бо Solver UI не реалізований.

1. Express у `apps/api/src/app.ts` передає запит у роутер, створений `createSearchRouter(dictionaryWords)` з `apps/api/src/routes/search.ts`.
2. Обробник `GET /search` викликає `validateSearchQuery(request.query)` у `apps/api/src/validation.ts`.
3. Валідатор перевіряє, що `mask` і `letters` є рядками, ігнорує всі пробільні символи (`\s`), перевіряє дозволені символи, обмежує довжину до 15 і приводить літери до верхнього регістру. Mask дозволяє `A–Z` та `_`, Letter Pool — лише `A–Z`. Повторений параметр, наприклад `mask=A&mask=E`, дає масив замість рядка і завершується `400 invalid_query`. Невідомі query-параметри ігноруються. Якщо обидва поля порожні, запит також відхиляється.
4. Якщо перевірка не пройшла, роутер кидає `AppError(400, 'invalid_query', ...)`. Express 5 передає його до `errorHandler` з `apps/api/src/errors.ts`, який повертає JSON:

   ```json
   {"error":{"code":"invalid_query","message":"..."}}
   ```

5. Якщо запит валідний, `findDictionaryWords(dictionaryWords, query)` у `routes/search.ts` перевіряє слова зі списку в пам’яті:
   - `matchesMask(word, mask)` вимагає однакову довжину; `_` відповідає будь-якій одній літері, решта позицій — точні збіги;
   - `matchesLetterPool(word, letters)` рахує кількість кожної доступної літери. Слово підходить, якщо не використовує жодну літеру частіше за її кількість у пулі; частину літер можна не використати;
   - якщо передані обидва критерії, слово повинно відповідати обом.
6. Результати сортуються за довжиною за зростанням, а для однакової довжини — за алфавітом A–Z. Повертаються перші 200. `truncated` дорівнює `true`, лише коли повний список збігів був довшим за 200.
7. Сервер віддає `200` і тіло:

   ```json
   {"words":["HABIT","PAINT","WAIST"],"truncated":false}
   ```

Пошук не читає і не змінює Postgres. Його джерело — `dictionaryWords`, завантажений на старті з `apps/api/assets/words.txt` функціями `readDictionaryWords()` і `parseDictionaryWords()` у `apps/api/src/dictionary.ts`.

### Що відбувається до запиту зі словником

`parseDictionaryWords(contents)` обрізає пробіли в рядках, переводить слова у верхній регістр, залишає лише унікальні слова з ASCII-літер A–Z довжиною 2–15. `readDictionaryWords()` читає файл через шлях, побудований від `import.meta.url`, тому він працює і з `src/`, і з production `dist/`.

## Крок 3: читання та збереження WordPattern

### Завантажити збережену колоду — `GET /api/patterns`

1. Клієнт надсилає `GET /api/patterns`.
2. Роутер `createPatternsRouter(repository)` у `apps/api/src/routes/patterns.ts` викликає `repository.listPatterns()`.
3. У production `repository` — це Postgres-реалізація з `apps/api/src/repositories/patterns.ts`. Метод отримує пул через `getPool()` і виконує SQL:

   ```sql
   SELECT id, word, clue_note, tag, created_at
   FROM word_patterns
   ORDER BY created_at DESC, id DESC
   ```

4. `toWordPattern(row)` перетворює формат БД у формат API: `clue_note` стає `clueNote`, час стає UTC ISO 8601 через `toISOString()`, а `length` обчислюється як `word.length` — окремої колонки для нього немає.
5. Відповідь має форму `200 { "patterns": [...] }`, включно з порожнім масивом, якщо збережених слів немає.

### Зберегти WordPattern — `POST /api/patterns`

Після того як майбутній UI дасть змогу вибрати результат і натиснути Save, очікуваний запит такий:

```http
POST /api/patterns
Content-Type: application/json
```

```json
{"word":"slate","clueNote":"An anagram hub","tag":"Anagram-Family"}
```

Зараз форма Save у браузері ще не реалізована, але серверний endpoint уже є.

1. JSON розбирає middleware `express.json({ limit: '10kb' })` у `createApp()` (`apps/api/src/app.ts`). Завелике тіло дає `413 payload_too_large`; некоректний JSON — `400 invalid_request`.
2. Обробник POST у `routes/patterns.ts` викликає `validateNewPattern(request.body)` із `apps/api/src/validation.ts`.
3. Валідатор спершу вимагає JSON-об’єкт, потім перевіряє поля саме в такому порядку:
   - `word`: обов’язковий рядок; обрізається по краях, приводиться до верхнього регістру, має бути 2–15 ASCII-літер A–Z;
   - `clueNote`: відсутнє, `null` чи порожнє після обрізання значення стає `null`; інакше це рядок максимум 280 символів;
   - `tag`: відсутнє, `null` чи порожнє значення стає `null`; інакше обрізається, переводиться в нижній регістр і має відповідати шаблону `^[a-z0-9]+(?:-[a-z0-9]+)*$` та мати довжину 1–30.

   Невідомі поля (зокрема переданий клієнтом `length`) ігноруються. Перша помилка повертає її власний код: `invalid_word`, `invalid_clue_note` або `invalid_tag`. Структурно некоректне тіло повертає `invalid_request`.

4. Після валідації маршрут передає нормалізований об’єкт `NewWordPattern` у `repository.createPattern(input)`.
5. Postgres-реалізація в `repositories/patterns.ts` виконує параметризований запит:

   ```sql
   INSERT INTO word_patterns (word, clue_note, tag)
   VALUES ($1, $2, $3)
   ON CONFLICT (word) DO NOTHING
   RETURNING id, word, clue_note, tag, created_at
   ```

   Параметри передаються окремо від SQL-тексту. Унікальність `word` забезпечується схемою БД; `ON CONFLICT` дозволяє конкурентним запитам не створити дублікат.
6. Якщо БД повернула рядок, `toWordPattern(row)` формує API-об’єкт з серверним `id`, похідним `length` і серверним часом `createdAt`. Роутер відповідає `201 { "pattern": ... }`.
7. Якщо `RETURNING` не повернув рядка через конфлікт унікального слова, репозиторій повертає `null`, а маршрут відповідає `409 duplicate_word`.
8. Помилки репозиторію проходять до спільного `errorHandler`: неочікувана помилка стає `500 internal_error`, без витоку внутрішніх деталей у відповіді.

## Межа між HTTP, логікою та БД

```text
HTTP запит
   │
   ▼
apps/api/src/app.ts — middleware та підключення роутерів
   │
   ├── /search   → routes/search.ts → validation.ts → словник у пам’яті
   │
   └── /patterns → routes/patterns.ts → validation.ts → Repository
                                                        │
                                                        ▼
                                          repositories/patterns.ts → Postgres
```

Типи контракту знаходяться у `apps/api/src/repositories/types.ts`: `WordPattern`, `NewWordPattern` і інтерфейс `Repository`. У тестах замість Postgres використовується `createFakeRepository()` з `apps/api/src/test/fakeRepository.ts`; для пошуку передається фіксований список із `apps/api/src/test/dictionary.ts`. Це дозволяє тестувати маршрути без реальної БД та залежності від повного словника. Перевірки Supertest для цього — у `apps/api/src/routes/search.test.ts` і `apps/api/src/routes/patterns.test.ts`; SQL репозиторію — у `apps/api/src/repositories/patterns.db.test.ts`.

## Основні файли та функції

| Файл | Функції / відповідальність |
| --- | --- |
| `apps/web/src/App.tsx` | Поточна стартова сторінка; викликає тільки перевірку версії API. Solver ще не підключений. |
| `apps/web/vite.config.ts` | Проксі `/api` із Vite на Express у розробці. |
| `apps/api/src/server.ts` | Створює production app, завантажує словник, передає Postgres-репозиторій; `startServer()` ініціалізує БД і запускає Express. |
| `apps/api/src/app.ts` | `createApp()` встановлює JSON-парсер, монтує маршрути та error middleware. |
| `apps/api/src/dictionary.ts` | `readDictionaryWords()`, `parseDictionaryWords()` — завантаження й нормалізація словника. |
| `apps/api/src/validation.ts` | `validateSearchQuery()`, `validateNewPattern()` — перевірка та нормалізація вхідних даних. |
| `apps/api/src/routes/search.ts` | `createSearchRouter()`, `findDictionaryWords()`, `matchesMask()`, `matchesLetterPool()` — пошук і його результат. |
| `apps/api/src/routes/patterns.ts` | `createPatternsRouter()` — `GET /patterns` і `POST /patterns`. |
| `apps/api/src/repositories/types.ts` | Типи `WordPattern`, `NewWordPattern` та контракт `Repository`. |
| `apps/api/src/repositories/patterns.ts` | `createPostgresPatternsRepository()` і SQL для читання/створення WordPattern. |
| `apps/api/src/errors.ts` | `AppError`, `errorHandler` — єдиний JSON-формат помилок. |
| `apps/api/src/test/fakeRepository.ts` | `createFakeRepository()` — реалізація репозиторію в пам’яті для тестів. |
