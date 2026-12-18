# Story 2: як працюють кроки 3–4 — видалення з Deck

Цей документ описує шлях **від відкриття Deck і натискання Delete у браузері до видалення `WordPattern` та пов’язаних `SolveAttempt` у Postgres**.

## 1. Відкриття Deck і завантаження колоди

1. У `apps/web/src/App.tsx` Player переходить за посиланням **Deck**. Hash стає `#deck`, після чого `App` монтує компонент `DeckPage` з `apps/web/src/views/DeckPage.tsx`.
2. Початковий `useEffect()` у `DeckPage` створює `AbortController` і викликає `fetchPatterns(controller.signal)` з `apps/web/src/api.ts`.
3. `fetchPatterns()` використовує спільний `request<T>()`, який виконує `fetch('/api/patterns', { signal })`. У розробці запит проходить через Vite proxy; у production браузер звертається до Express з того самого origin.
4. У `apps/api/src/app.ts` Express передає `GET /api/patterns` у `createPatternsRouter()` з `apps/api/src/routes/patterns.ts`. Обробник викликає `repository.listPatterns()`.
5. Production-репозиторій `createPostgresPatternsRepository()` у `apps/api/src/repositories/patterns.ts` читає `word_patterns`, сортує за `created_at DESC, id DESC` і перетворює рядки на `WordPattern`. API повертає `200 { "patterns": [...] }`.
6. `DeckPage` показує збережені слова. Поки запит виконується, `StatusMessage` показує `Loading your deck…` з `role="status"`. У разі помилки показується `Could not load the deck.` з `role="alert"` і кнопкою **Retry**; помилка не маскується як порожня колода. Якщо відповідь порожня, показується потрібний empty state.

## 2. Натискання Delete і підтвердження

1. Кожний `WordPattern` рендериться окремим рядком `<li>` у `DeckPage`. Word, derived length, Clue Note та Tag показуються як текст; довгий вміст переноситься, а повне значення доступне через `title`.
2. Натискання кнопки **Delete** викликає `setSelectedPattern(pattern)`. React оновлює компонент, а `useEffect()` викликає `dialogRef.current.showModal()` для нативного `<dialog>`.
3. Заголовок діалогу задає доступне ім’я `Delete <WORD>?`; попередження має точний текст `This also deletes its drill attempts and their stats.`
4. **Cancel** викликає `closeDialog()`: діалог закривається, HTTP-запит не надсилається. Підтвердження викликає `confirmDelete()`.

## 3. Підтвердження: браузер → HTTP → Postgres

1. `confirmDelete()` захищає від повторного submit за допомогою `deletingRef`, вимикає кнопки та оголошує `Deleting…` у `role="status"`.
2. Функція `deletePattern(id)` у `apps/web/src/api.ts` надсилає:

   ```http
   DELETE /api/patterns/<id>
   ```

   Тіло запиту відсутнє.
3. Спільний `request<void>()` робить `fetch()`. Якщо сервер відповів `204`, `request<T>()` **не викликає `response.json()`**, бо у відповіді немає тіла. Для помилкових відповідей він читає JSON і кидає `ApiError` зі статусом і кодом.
4. У `apps/api/src/routes/patterns.ts` обробник `DELETE /patterns/:id` передає `request.params.id` у `validatePatternId()` з `apps/api/src/validation.ts`. Валідатор приймає тільки рядок `/^[1-9]\d*$/`, залишає його рядком, а не перетворює на JavaScript `number`.
   - Некоректний формат → `400 invalid_request`.
   - Валідний ID, якого немає, → `404 pattern_not_found`.
5. Для валідного ID маршрут викликає `repository.deletePattern(id)`. У production це метод репозиторію `apps/api/src/repositories/patterns.ts`; він виконує параметризований запит:

   ```sql
   DELETE FROM word_patterns WHERE id = $1 RETURNING id
   ```

   Рядок повернувся → метод повертає `true`; рядок відсутній → `false`. Переповнення PostgreSQL `int4` (`22003`) також перетворюється на `false`, тому маршрут повертає `404`, а не `500`. Інші неочікувані помилки доходять до `errorHandler` з `apps/api/src/errors.ts` і стають `500 internal_error`.
6. Коли Postgres видаляє рядок із `word_patterns`, зовнішній ключ `solve_attempts.pattern_id` з `ON DELETE CASCADE` у `apps/api/migrations/001_initial_schema.sql` автоматично видаляє пов’язані `SolveAttempt`. Окремий SQL-запит для спроб не потрібен.
7. Якщо видалення успішне, маршрут надсилає `204` без тіла. `confirmDelete()` прибирає `WordPattern` зі стану, показує нейтральне повідомлення зі статусною роллю і переносить фокус на наступний рядок. Якщо видалено останній рядок — фокус переходить на попередній; якщо колода стала порожньою — на focusable empty state.
8. Якщо API повернув `404 pattern_not_found`, `DeckPage` показує `That word is already gone.` як alert і повторно завантажує колоду через `loadPatterns()`. Інша помилка показує `Could not delete the word.`; рядок залишається в інтерфейсі.

## 4. Основні файли та функції

| Файл | Функції / відповідальність |
| --- | --- |
| `apps/web/src/App.tsx` | Hash-навігація; монтує `DeckPage` для `#deck`. |
| `apps/web/src/views/DeckPage.tsx` | Початкове завантаження, retry, рядки Deck, діалог, `confirmDelete()`, повідомлення та фокус. |
| `apps/web/src/api.ts` | `fetchPatterns()`, `deletePattern()` і спільний `request<T>()`; 204 обробляється без JSON parsing. |
| `apps/api/src/app.ts` | Монтує `createPatternsRouter()` у Express app. |
| `apps/api/src/routes/patterns.ts` | `GET /patterns` і `DELETE /patterns/:id`; валідація та HTTP-відповіді. |
| `apps/api/src/validation.ts` | `validatePatternId()` перевіряє формат шляху. |
| `apps/api/src/repositories/patterns.ts` | `listPatterns()` та `deletePattern()` виконують SQL для Postgres. |
| `apps/api/migrations/001_initial_schema.sql` | Зовнішній ключ, який каскадно видаляє `SolveAttempt`. |
| `apps/web/src/views/DeckPage.test.tsx` | Тести станів Deck, діалогу, помилок і фокусу. |
| `apps/api/src/routes/patterns.test.ts` | Supertest-тести статусів і контракту DELETE. |
| `apps/api/src/repositories/patterns.db.test.ts` | Реальний Postgres: каскад, конкурентні видалення та int4 overflow. |
| `e2e/deck.spec.ts` | Браузерний flow: Cancel не надсилає запит, підтверджене видалення проходить через API до тестової БД. |
