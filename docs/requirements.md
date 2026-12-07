# Product Requirements

> **Status:** draft.


---

## 1. Product overview

**Clue & Anagram Lab** is a lightweight web app for solving and practicing tricky word patterns. Crossword solvers and mobile word-game players (such as *Words of Wonders* fans) often get stuck on unfamiliar short words, recurring crosswordese, and scrambled letter wheels without a focused way to train their weak spots. The app combines an instant pattern-and-anagram solver with a personal practice deck and solve-speed stats.

## 2. Users

Everyone who loves crosswords.

## 3. User stories

* As a word-puzzle player, I want to search a built-in English word list using a letter mask (like `_ A _ _ T`) or a pool of scrambled letters (like `A E P L T`) so that I can find valid words when I get stuck.
* As a solver, I want to save unfamiliar words with a short clue note and a category tag (such as `crosswordese`, `vowel-heavy`, or `5-letter`) so that I can build a personal study deck.
* As a learner, I want to run a quick 5-word practice drill from my saved deck (or a starter pack) showing either a masked pattern or scrambled letters so that I can test my recall.
* As a learner, I want the app to log whether I got each word right and how fast I answered so that I do not have to track my progress manually.
* As a solver, I want to view a chart of my accuracy and average solve time by word length and tag so that I can focus on the patterns that slow me down.

## 4. Scope

### In scope (MVP)

* **Entities & Storage:** Two main entities—`WordPattern` (word, clue note, tag, length) and `SolveAttempt` (pattern reference, solved boolean, solve time in milliseconds, timestamp)—stored in a lightweight database such as SQLite, plus a free static English word list loaded into memory by Express on startup.
* **Backend API (Node.js/Express):**
* `GET /api/search?mask=...&letters=...` for constraint-based mask and anagram matching.
* `GET`, `POST`, and `DELETE /api/patterns` to manage the saved deck (pre-seeded with 15–20 starter words so the app works immediately).
* `POST /api/attempts` to log drill results.
* `GET /api/stats` to return aggregated accuracy and average solve time grouped by word length and tag.


* **Frontend UI (React):**
* **Solver View:** Inputs for letter mask and anagram letters, instant filtered results, and a one-click **Save to Deck** button.
* **Practice Drill View:** A 5-question flashcard-style drill with a simple timer, text input, and immediate right/wrong feedback.
* **Stats View:** One clean bar chart showing accuracy and solve speed by word length, plus a list of the most-missed words.



### Out of Scope

* **User accounts & login:** No registration, passwords, OAuth, or multi-user permissions (runs as a single-user local or demo workspace).
* **Payments & paid APIs:** No subscriptions, paywalls, or paid dictionary/AI definition services.
* **Native mobile apps & offline sync:** Web browser only; no iOS/Android builds or complex PWA caching.
* **Full crossword grid builder:** No interactive 15×15 grid editor, clue-publishing workflow, or multiplayer leaderboards.
* **Automated notifications:** No email reminders, push alerts, or background cron jobs.
* **Smart Review Queue:** `./features/smart-review-queue`

## 5. Acceptance criteria

<!--
For each user story, list checks that prove it works. They become your tests.

Story 1:
- Given ..., when ..., then ...
- ...
-->

## 6. Data

<!--
What information does the application store or show? List the main entities and their fields.
Example: Task — title (required, max 100 characters), due date (optional), done (true/false).
Where the data is stored is an architecture decision: see docs/architecture.md.
-->

## 7. Open questions

<!-- Things you have not decided yet. -->



