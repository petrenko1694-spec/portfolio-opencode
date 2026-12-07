# Glossary

> **Status:** draft.

| Term | Meaning in this app | Not to be confused with | In code (table / type name) |
| --- | --- | --- | --- |
| **WordPattern** | A word saved to the user's personal study deck along with its optional clue note and category tag. | **DictionaryWord** (a read-only word from the built-in lookup file) | `word_patterns` table / `WordPattern` type |
| --- | --- | --- | --- |
| **SolveAttempt** | A recorded result from one drill question, storing whether the answer was right and how fast it was solved. | **Drill Session** (the temporary 5-word UI round) | `solve_attempts` table / `SolveAttempt` type |
| --- | --- | --- | --- |
| **Player (Single User)** | The sole person using the app in one local workspace without login or permission tiers. | **Solver (View)** (the word-lookup screen) | None (no `users` or `roles` table) |
| --- | --- | --- | --- |
| **DictionaryWord** | A read-only English word loaded into Express memory from a static file for fast pattern searches. | **WordPattern** (a word saved to the database) | `dictionaryWords` (`string[]` in memory) |
| --- | --- | --- | --- |
| **Solver (View)** | The search screen where the player enters a mask or anagram letters to find matching dictionary words. | **Player** (the user role) or **Practice Drill** (the quiz screen) | `<SolverPage />` / `GET /api/search` |
| --- | --- | --- | --- |
| **Mask** | A fixed-length positional pattern using known letters and wildcards (such as `_ A _ _ T`) to match words by letter placement. | **Letter Pool** (an unordered set of letters to rearrange) | `mask` query param (`string`) |
| --- | --- | --- | --- |
| **Letter Pool (Anagram)** | An unordered set of available letters (such as `A E P L T`) used to find valid words formed from those letters. | **Mask** (a position-locked pattern) | `letters` query param (`string`) |
| --- | --- | --- | --- |
| **Clue Note** | A short personal hint or definition written by the player when saving a `WordPattern` to their deck. | **Drill Prompt** (the masked or scrambled challenge shown during a quiz) | `word_patterns.clue_note` (`string | null`) |
| --- | --- | --- | --- |
| **Drill Prompt** | The scrambled letters or masked pattern shown to the player during a practice question to test recall. | **Clue Note** (the saved personal hint) | `DrillQuestion.prompt` (`string`) |
| --- | --- | --- | --- |
| **Drill Session** | A temporary batch of 5 practice questions held in React state for one round of play. | **SolveAttempt** (a single persisted answer in the database) | `drillQueue` (`DrillQuestion[]` in state) |
| --- | --- | --- | --- |
| **Tag** | A user-assigned label (such as `crosswordese` or `vowel-heavy`) used to group words and filter stats. | **Box Level** (the automated post-MVP review tier) | `word_patterns.tag` (`string`) |
| --- | --- | --- | --- |
| **Box Level** | A post-MVP spaced-repetition tier (1–5) that sets how many days to wait before reviewing a word again. | **Tag** (a manual category label) | `word_patterns.box_level` (`number`, post-MVP) |
| --- | --- | --- | --- |
| **Starter Pack** | The initial 15–20 sample `WordPattern` rows seeded into the database on first startup so the app works immediately. | **Due Queue** (post-MVP scheduled words ready for daily review) | `seedPatterns` (`seed.js` / `seed.ts`) |
| --- | --- | --- | --- |
| **Due Queue** | A post-MVP filtered list of saved `WordPattern` items whose `next_review_at` timestamp has passed. | **Starter Pack** (initial seed data) | `GET /api/drill/due` (post-MVP) |
| --- | --- | --- | --- |
| **Practice Drill** | The quiz screen where the player guesses words from their saved `WordPattern` deck using masked or scrambled prompts. | **Solver (View)** (the word-lookup screen) or **Drill Session** (one 5-question round) | `<PracticeDrillPage />` |
