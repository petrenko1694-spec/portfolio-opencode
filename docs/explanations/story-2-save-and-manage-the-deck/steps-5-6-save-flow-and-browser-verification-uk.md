# Story 2: як працюють кроки 5–6 — збереження та перевірка в браузері

Цей документ описує шлях **від натискання Save у Solver до запису `WordPattern` у Postgres**, а також те, як кроки 5–6 перевіряють стани помилок, повторну відправку та повний браузерний flow.

## 1. Клік Save у Solver

1. `apps/web/src/views/SolverPage.tsx` показує результати пошуку. Якщо слово ще не позначене як `Saved`, натискання **Save to Deck** викликає `openSaveForm(word)` і відкриває inline-форму. У ній слово є текстом лише для читання; Player вводить optional **Clue Note** та **Tag**.
2. Натискання **Save** або submit клавішею Enter викликає `handleSave(event)`.
3. Перед запитом `handleSave()` перевіряє `selectedWord`, стан збереження та `savedWords`. `savingRef` не дає відправити два POST-запити подвійним кліком. Під час очікування:
   - кнопка стає disabled і показує `Saving…`;
   - окремий прихований для зору елемент із `role="status"` оголошує `Saving…` скринрідеру;
   - кнопка Search також вимикається, щоб поточний результат не зник під час збереження.
4. Значення передаються в `savePattern()` з `apps/web/src/api.ts`. Clue Note обрізається по краях, Tag обрізається, а порожні значення надсилаються як `null`:

   ```json
   {"word":"SLATE","clueNote":"An anagram hub","tag":"crosswordese"}
   ```

5. `savePattern()` формує `POST /api/patterns` із `Content-Type: application/json`. `request<T>()` у тому ж файлі викликає `fetch()` і розбирає JSON-відповідь або помилку `ApiError`.

## 2. Серверна перевірка та запис

1. У розробці відносний `/api/patterns` проходить через Vite proxy до Express; у production браузер і API працюють з одного origin.
2. `createApp()` у `apps/api/src/app.ts` встановлює `express.json({ limit: '10kb' })` і монтує `createPatternsRouter(repository)` з `apps/api/src/routes/patterns.ts`.
3. Обробник `POST /patterns` викликає `validateNewPattern(request.body)` з `apps/api/src/validation.ts`. Спершу тіло має бути звичайним об’єктом; далі поля перевіряються в порядку `word` → `clueNote` → `tag`. Валідатор нормалізує слово, обрізає Clue Note та нормалізує Tag.
4. Для валідного тіла маршрут викликає `repository.createPattern(input)`. Production-реалізація `createPostgresPatternsRepository()` з `apps/api/src/repositories/patterns.ts` виконує параметризований SQL:

   ```sql
   INSERT INTO word_patterns (word, clue_note, tag)
   VALUES ($1, $2, $3)
   ON CONFLICT (word) DO NOTHING
   RETURNING id, word, clue_note, tag, created_at
   ```

5. Якщо Postgres вставив рядок, репозиторій повертає `WordPattern` із похідним `length` і серверним `createdAt`; маршрут відповідає `201 { "pattern": ... }`. Якщо таке нормалізоване слово вже є, `createPattern()` повертає `null`, а маршрут відповідає `409 duplicate_word`. Обмеження унікальності в Postgres робить це безпечним і для конкурентних запитів.

## 3. Як Solver обробляє відповіді

- **Успіх `201`:** `handleSave()` додає слово до локального `savedWords`, закриває форму, показує `Saved to your deck.` як `role="status"` і встановлює фокус на контейнер результату. Після цього результат показує `Saved`, а **Save to Deck** залишається на екрані disabled.
- **Дублікат `409 duplicate_word`:** форма залишається відкритою, слово додається до локального saved-set і позначається `Saved`; показується `That word is already in your deck.` як `role="alert"`. Зберегти його повторно через цю форму не можна.
- **Помилка Clue Note або Tag:** форма та введені значення залишаються; `invalid_clue_note` показує `Use at most 280 characters.`, а `invalid_tag` — `Use 1–30 lowercase letters, digits or single hyphens.`. Обидва повідомлення мають `role="alert"`.
- **Непередбачена помилка сервера або мережі:** форма та Clue Note/Tag залишаються, показується `Could not save the word.` як alert. Кнопка Save знову активна. Окремої кнопки Retry немає: повторне натискання Save виконує той самий POST із тими самими значеннями.

## 4. Що перевіряють кроки 5–6

### React Testing Library

`apps/web/src/views/SolverPage.test.tsx` перевіряє, що:

- під час запиту кнопка disabled, показує `Saving…`, а loading announcement має `role="status"`;
- після непередбаченої помилки Clue Note та Tag зберігаються у формі;
- повторне натискання Save відправляє ті самі поля вдруге, і успішна відповідь закриває форму;
- як серверна помилка, так і відхилений мережевий запит дають потрібний загальний alert;
- успішне збереження повертає фокус до результату, а duplicate лишає форму відкритою й позначає результат Saved.

### Playwright: браузер → Vite → Express → Postgres

1. `e2e/solver.spec.ts` відкриває Solver, перевіряє пошук та збережений Starter Pack результат `SLATE`, зберігає незбережений `ABLE`, перезавантажує сторінку й перевіряє, що `ABLE` лишився позначеним `Saved`.
2. `e2e/deck.spec.ts` окремо перевіряє Deck: Cancel не надсилає DELETE; підтвердження для `ABLE` повертає `204`, прибирає рядок і переміщує фокус.
3. `npm run test:e2e` перед Playwright запускає `npm run db:reset` на окремому `TEST_DATABASE_URL`. E2E не має використовувати базу розробки; тести виконуються послідовно, бо змінюють тестову базу.

## 5. Основні файли та функції

| Файл | Функції / відповідальність |
| --- | --- |
| `apps/web/src/App.tsx` | Hash-навігація та монтування Solver або Deck. |
| `apps/web/src/views/SolverPage.tsx` | `openSaveForm()`, `handleSave()`, `savedWords`, feedback і фокус після успіху. |
| `apps/web/src/api.ts` | `savePattern()` надсилає POST; `request<T>()` розбирає відповідь та `ApiError`. |
| `apps/api/src/app.ts` | JSON parser і монтування `createPatternsRouter()`. |
| `apps/api/src/routes/patterns.ts` | Валідує `POST /patterns`, викликає репозиторій і формує `201`, `409` або помилку. |
| `apps/api/src/validation.ts` | `validateNewPattern()` нормалізує поля та визначає їхні помилки. |
| `apps/api/src/repositories/patterns.ts` | `createPattern()` записує `WordPattern` у Postgres із захистом від дублювання. |
| `apps/web/src/views/SolverPage.test.tsx` | Тести loading, ролей повідомлень, збереження значень і retry. |
| `e2e/solver.spec.ts`, `e2e/deck.spec.ts` | Перевіряють пов’язаний browser-to-Postgres flow з окремою тестовою базою. |
