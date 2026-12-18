import type { Pool } from 'pg';
import type { NewWordPattern, Repository, WordPattern } from './types.ts';

interface WordPatternRow {
  id: number;
  word: string;
  clue_note: string | null;
  tag: string | null;
  created_at: Date;
}

function toWordPattern(row: WordPatternRow): WordPattern {
  return {
    id: row.id,
    word: row.word,
    length: row.word.length,
    clueNote: row.clue_note,
    tag: row.tag,
    createdAt: row.created_at.toISOString(),
  };
}

// The pool is passed as a thunk and only called inside the methods, so creating this
// repository never needs DATABASE_URL or opens a connection (importing server.ts stays safe).
export function createPostgresPatternsRepository(getPool: () => Pool): Repository {
  return {
    async listPatterns() {
      const result = await getPool().query<WordPatternRow>(
        `SELECT id, word, clue_note, tag, created_at
         FROM word_patterns
         ORDER BY created_at DESC, id DESC`,
      );
      return result.rows.map(toWordPattern);
    },

    async createPattern(input: NewWordPattern) {
      const result = await getPool().query<WordPatternRow>(
        `INSERT INTO word_patterns (word, clue_note, tag)
         VALUES ($1, $2, $3)
         ON CONFLICT (word) DO NOTHING
         RETURNING id, word, clue_note, tag, created_at`,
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
        if (
          typeof error === 'object' &&
          error !== null &&
          'code' in error &&
          error.code === '22003'
        ) {
          return false;
        }
        throw error;
      }
    },
  };
}
