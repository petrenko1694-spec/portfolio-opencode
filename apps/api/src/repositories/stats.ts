import type { Pool } from 'pg';
import type { StatsGroup, StatsRepository } from './types.ts';

export interface StatsTotals {
  /** Must be at least 1; groups with no attempts are omitted before calling toStatsGroup. */
  attempts: number;
  solved: number;
  solvedTimeSumMs: number;
}

// Shared by the Postgres and fake repositories so accuracy and average rounding cannot drift.
export function toStatsGroup(totals: StatsTotals): StatsGroup {
  if (totals.attempts < 1) {
    throw new RangeError('toStatsGroup requires at least one attempt');
  }

  return {
    attempts: totals.attempts,
    solved: totals.solved,
    accuracy: Math.round((totals.solved * 1000) / totals.attempts) / 1000,
    averageSolveTimeMs:
      totals.solved === 0 ? null : Math.round(totals.solvedTimeSumMs / totals.solved),
  };
}

interface LengthStatsRow {
  length: number;
  attempts: number;
  solved: number;
  solved_time_sum: string;
}

interface TagStatsRow {
  tag: string;
  attempts: number;
  solved: number;
  solved_time_sum: string;
}

interface MostMissedRow {
  pattern_id: number;
  word: string;
  unsolved_count: number;
  last_attempt_at: Date;
}

// The pool is passed as a thunk and only called inside the methods, so creating this
// repository never needs DATABASE_URL or opens a connection.
export function createPostgresStatsRepository(getPool: () => Pool): StatsRepository {
  return {
    async getStats() {
      const pool = getPool();

      const lengthResult = await pool.query<LengthStatsRow>(
        `SELECT length(p.word) AS length,
                COUNT(*) FILTER (WHERE a.id IS NOT NULL)::int AS attempts,
                COUNT(*) FILTER (WHERE a.solved)::int AS solved,
                COALESCE(SUM(a.solve_time_ms) FILTER (WHERE a.solved), 0)::bigint AS solved_time_sum
         FROM solve_attempts a
         JOIN word_patterns p ON p.id = a.pattern_id
         GROUP BY length(p.word)
         ORDER BY length(p.word) ASC`,
      );
      const tagResult = await pool.query<TagStatsRow>(
        `SELECT p.tag AS tag,
                COUNT(*)::int AS attempts,
                COUNT(*) FILTER (WHERE a.solved)::int AS solved,
                COALESCE(SUM(a.solve_time_ms) FILTER (WHERE a.solved), 0)::bigint AS solved_time_sum
         FROM solve_attempts a
         JOIN word_patterns p ON p.id = a.pattern_id
         WHERE p.tag IS NOT NULL
         GROUP BY p.tag
         ORDER BY p.tag COLLATE "C" ASC`,
      );
      const missedResult = await pool.query<MostMissedRow>(
        `SELECT p.id AS pattern_id,
                p.word AS word,
                COUNT(*) FILTER (WHERE NOT a.solved)::int AS unsolved_count,
                MAX(a.created_at) AS last_attempt_at
         FROM solve_attempts a
         JOIN word_patterns p ON p.id = a.pattern_id
         GROUP BY p.id, p.word
         HAVING COUNT(*) FILTER (WHERE NOT a.solved) > 0
         ORDER BY unsolved_count DESC, last_attempt_at DESC, p.id ASC
         LIMIT 10`,
      );
      const untaggedResult = await pool.query<{ untagged_words: number }>(
        `SELECT COUNT(*)::int AS untagged_words
         FROM word_patterns
         WHERE tag IS NULL`,
      );

      return {
        byLength: lengthResult.rows.map((row) => ({
          length: row.length,
          ...toStatsGroup({
            attempts: row.attempts,
            solved: row.solved,
            solvedTimeSumMs: Number(row.solved_time_sum),
          }),
        })),
        byTag: tagResult.rows.map((row) => ({
          tag: row.tag,
          ...toStatsGroup({
            attempts: row.attempts,
            solved: row.solved,
            solvedTimeSumMs: Number(row.solved_time_sum),
          }),
        })),
        mostMissed: missedResult.rows.map((row) => ({
          patternId: row.pattern_id,
          word: row.word,
          unsolvedCount: row.unsolved_count,
          lastAttemptAt: row.last_attempt_at.toISOString(),
        })),
        untaggedWords: untaggedResult.rows[0]?.untagged_words ?? 0,
      };
    },
  };
}
