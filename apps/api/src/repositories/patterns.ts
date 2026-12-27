import type { Pool } from 'pg';
import type {
  NewWordPattern,
  PatternsRepository,
  StarterPackWord,
  WordPattern,
} from './types.ts';
import { postgresErrorCode } from './postgresErrors.ts';

// Picks Starter Pack entries in file order, skipping words already present, up to `needed`.
export function selectTopUpCandidates(
  starterPack: readonly StarterPackWord[],
  existingWords: ReadonlySet<string>,
  needed: number,
): StarterPackWord[] {
  const candidates: StarterPackWord[] = [];
  const seen = new Set(existingWords);
  for (const entry of starterPack) {
    if (candidates.length >= needed) break;
    if (seen.has(entry.word)) continue;
    seen.add(entry.word);
    candidates.push(entry);
  }
  return candidates;
}

interface WordPatternRow {
  id: number;
  word: string;
  clue_note: string | null;
  tag: string | null;
  created_at: Date;
  box_level: number;
  next_review_at: Date;
}

interface DueQueueRow extends WordPatternRow {
  due_count: number;
}

function toWordPattern(row: WordPatternRow): WordPattern {
  return {
    id: row.id,
    word: row.word,
    length: row.word.length,
    clueNote: row.clue_note,
    tag: row.tag,
    createdAt: row.created_at.toISOString(),
    boxLevel: row.box_level,
    nextReviewAt: row.next_review_at.toISOString(),
  };
}

// The pool is passed as a thunk and only called inside the methods, so creating this
// repository never needs DATABASE_URL or opens a connection (importing server.ts stays safe).
export function createPostgresPatternsRepository(
  getPool: () => Pool,
  starterPack: readonly StarterPackWord[] = [],
): PatternsRepository {
  return {
    async listPatterns() {
      const result = await getPool().query<WordPatternRow>(
        `SELECT id, word, clue_note, tag, created_at, box_level, next_review_at
         FROM word_patterns
         ORDER BY created_at DESC, id DESC`,
      );
      return result.rows.map(toWordPattern);
    },

    async createPattern(input: NewWordPattern) {
      // A single database timestamp sets both created_at and next_review_at so a new word
      // starts at Box 1 and is due immediately. The CTE uses WHERE true so ON CONFLICT
      // is not parsed as a join condition.
      const result = await getPool().query<WordPatternRow>(
        `WITH scheduled AS (SELECT now() AS at)
         INSERT INTO word_patterns (word, clue_note, tag, created_at, box_level, next_review_at)
         SELECT $1::text, $2::text, $3::text, scheduled.at, 1, scheduled.at
         FROM scheduled
         WHERE true
         ON CONFLICT (word) DO NOTHING
         RETURNING id, word, clue_note, tag, created_at, box_level, next_review_at`,
        [input.word, input.clueNote, input.tag],
      );
      const row = result.rows[0];
      // No row means the normalized word is already in the deck.
      return row ? toWordPattern(row) : null;
    },

    async deletePattern(id: string) {
      try {
        const result = await getPool().query<{ id: number }>(
          'DELETE FROM word_patterns WHERE id = $1 RETURNING id',
          [id],
        );
        return result.rows.length > 0;
      } catch (error: unknown) {
        // A syntactically valid but out-of-range path id cannot match a PostgreSQL int4 id.
        if (postgresErrorCode(error) === '22003') {
          return false;
        }
        throw error;
      }
    },

    async topUpDeck() {
      const client = await getPool().connect();
      try {
        await client.query('BEGIN');

        const existing = await client.query<{ word: string }>('SELECT word FROM word_patterns');
        const needed = Math.max(0, 5 - existing.rows.length);
        const existingWords = new Set(existing.rows.map((row) => row.word));
        const candidates = selectTopUpCandidates(starterPack, existingWords, needed);

        const added: WordPattern[] = [];
        for (const entry of candidates) {
          const result = await client.query<WordPatternRow>(
            `WITH scheduled AS (SELECT now() AS at)
             INSERT INTO word_patterns (word, clue_note, tag, created_at, box_level, next_review_at)
             SELECT $1::text, $2::text, $3::text, scheduled.at, 1, scheduled.at
             FROM scheduled
             WHERE true
             ON CONFLICT (word) DO NOTHING
             RETURNING id, word, clue_note, tag, created_at, box_level, next_review_at`,
            [entry.word, entry.clueNote, entry.tag],
          );
          const row = result.rows[0];
          if (row) added.push(toWordPattern(row));
        }

        await client.query('COMMIT');
        return added;
      } catch (error) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // Preserve the original failure if the connection cannot roll back.
        }
        throw error;
      } finally {
        client.release();
      }
    },

    async getDueQueue() {
      // Window count runs before LIMIT, so dueCount counts every saved due word.
      const result = await getPool().query<DueQueueRow>(
        `SELECT id, word, clue_note, tag, created_at, box_level, next_review_at,
                (COUNT(*) OVER ())::int AS due_count
         FROM word_patterns
         WHERE next_review_at <= now()
         ORDER BY box_level ASC, next_review_at ASC, id ASC
         LIMIT 10`,
      );
      return {
        patterns: result.rows.map(toWordPattern),
        dueCount: result.rows[0]?.due_count ?? 0,
      };
    },
  };
}
