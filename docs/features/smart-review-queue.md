# Smart Review Queue

> **Status:** in progress — the contracted behavior is in `docs/requirements.md` §5.7 (Story 6) and `docs/glossary.md`; the contract supersedes this sketch where they differ (for example, `solveTimeMs` does not affect the schedule, and the due response also returns `dueCount`). Not yet implemented.

Once the core loop works end to end, the highest-value next addition is a **Smart Review Queue** using Leitner box scheduling.

* **User Stories:**
* As a returning player, I want my daily drill to prioritize words I missed or solved slowly so that I spend time on weak patterns instead of words I already know.
* As a player, I want to see how many words are due for review today so that I have a clear stopping point for each practice session.


* **Rough Acceptance Criteria:**
* Each `WordPattern` tracks a `box_level` (1 to 5) and a `next_review_at` timestamp.
* A correct drill answer moves the word up one box and sets `next_review_at` further ahead (for example: 1, 3, 7, 14, and 30 days); an incorrect answer resets it to Box 1 so it is due immediately.
* `GET /api/drill/due` returns up to 10 due patterns sorted by lowest `box_level` and oldest `next_review_at`.
* The Practice Drill page shows a **Due Today** count and defaults to the due queue when due words exist, with an option to switch to free practice.


* **Parts of the App It Touches:**
* **Data:** Adds `box_level` (integer) and `next_review_at` (timestamp) fields to `WordPattern`.
* **API:** Adds `GET /api/drill/due` and updates `POST /api/attempts` to recalculate `box_level` and `next_review_at` when an attempt is saved.
* **UI:** Adds a **Due Today** badge in the header and a **Due Queue / Free Practice** toggle on the Practice Drill view.
* **Roles:** None (stays single-user with no role-based access control).