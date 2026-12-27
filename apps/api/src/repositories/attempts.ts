import type { Pool, PoolClient } from 'pg';
import type {
  AttemptsRepository,
  DrillMode,
  NewSolveAttempt,
  SolveAttempt,
} from './types.ts';
import { postgresErrorCode } from './postgresErrors.ts';

interface SolveAttemptRow {
  id: number;
  attempt_id: string;
  pattern_id: number;
  solved: boolean;
  solve_time_ms: number;
  mode: DrillMode;
  prompt: string;
  created_at: Date;
}

function toSolveAttempt(row: SolveAttemptRow): SolveAttempt {
  return {
    id: row.id,
    attemptId: row.attempt_id,
    patternId: row.pattern_id,
    solved: row.solved,
    solveTimeMs: row.solve_time_ms,
    mode: row.mode,
    prompt: row.prompt,
    createdAt: row.created_at.toISOString(),
  };
}

const MAX_INT4 = 2147483647;

async function findAttempt(client: PoolClient, attemptId: string): Promise<SolveAttempt | null> {
  const result = await client.query<SolveAttemptRow>(
    `SELECT id, attempt_id, pattern_id, solved, solve_time_ms, mode, prompt, created_at
     FROM solve_attempts
     WHERE attempt_id = $1`,
    [attemptId],
  );
  const row = result.rows[0];
  return row ? toSolveAttempt(row) : null;
}

// The pool is passed as a thunk and only called inside the methods, so creating this
// repository never needs DATABASE_URL or opens a connection.
export function createPostgresAttemptsRepository(getPool: () => Pool): AttemptsRepository {
  return {
    async createAttempt(input: NewSolveAttempt) {
      const client = await getPool().connect();
      let inTransaction = false;

      try {
        await client.query('BEGIN');
        inTransaction = true;

        // The unique constraint serializes successful inserts, but an out-of-int4
        // patternId cannot reach that conflict path. Serialize every request with the
        // same attemptId before checking for an existing row or validating the range.
        await client.query(
          'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
          [`solve-attempt:${input.attemptId}`],
        );

        const existing = await findAttempt(client, input.attemptId);
        if (existing) {
          await client.query('COMMIT');
          inTransaction = false;
          return { attempt: existing, created: false };
        }

        // Positive integers above int4 cannot exist. Guard explicitly because large
        // exponent-form numbers (for example 1e21) stringify as "1e+21" and fail with
        // 22P02 instead of 22003.
        if (input.patternId > MAX_INT4) {
          await client.query('COMMIT');
          inTransaction = false;
          return null;
        }

        let inserted: SolveAttemptRow | undefined;
        try {
          const result = await client.query<SolveAttemptRow>(
            `INSERT INTO solve_attempts (attempt_id, pattern_id, solved, solve_time_ms, mode, prompt)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (attempt_id) DO NOTHING
             RETURNING id, attempt_id, pattern_id, solved, solve_time_ms, mode, prompt, created_at`,
            [
              input.attemptId,
              input.patternId,
              input.solved,
              input.solveTimeMs,
              input.mode,
              input.prompt,
            ],
          );
          inserted = result.rows[0];
        } catch (error: unknown) {
          // 23503: pattern deleted or missing. 22003: patternId outside PostgreSQL int4.
          const code = postgresErrorCode(error);
          if (code !== '23503' && code !== '22003') throw error;

          await client.query('ROLLBACK');
          inTransaction = false;
          return null;
        }

        if (inserted) {
          // Update the pattern's schedule in the same transaction as the new attempt. The
          // single UPDATE derives the new values from the row's current box_level, so
          // concurrent distinct attempts serialize on the row lock without lost updates.
          const updated = await client.query<{ id: number }>(
            `UPDATE word_patterns
             SET box_level = CASE
                   WHEN $1::boolean THEN LEAST(box_level + 1, 5)
                   ELSE 1
                 END,
                 next_review_at = CASE
                   WHEN NOT $1::boolean THEN $2::timestamptz
                   ELSE $2::timestamptz + CASE box_level
                     WHEN 1 THEN interval '24 hours'
                     WHEN 2 THEN interval '72 hours'
                     WHEN 3 THEN interval '168 hours'
                     WHEN 4 THEN interval '336 hours'
                     ELSE interval '720 hours'
                   END
                 END
             WHERE id = $3
             RETURNING id`,
            [inserted.solved, inserted.created_at.toISOString(), inserted.pattern_id],
          );
          if (updated.rowCount !== 1) {
            throw new Error('Attempt schedule update did not match its pattern.');
          }
          await client.query('COMMIT');
          inTransaction = false;
          return { attempt: toSolveAttempt(inserted), created: true };
        }

        // A writer that does not take the advisory lock may still win the unique key.
        const concurrent = await findAttempt(client, input.attemptId);
        if (!concurrent) {
          throw new Error('Attempt conflict could not be resolved.');
        }

        await client.query('COMMIT');
        inTransaction = false;
        return { attempt: concurrent, created: false };
      } catch (error: unknown) {
        if (inTransaction) {
          await client.query('ROLLBACK').catch(() => undefined);
        }
        throw error;
      } finally {
        client.release();
      }
    },
  };
}
