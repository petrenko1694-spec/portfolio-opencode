import { describe, expect, it } from 'vitest';
import { createPool } from '../db/pool.ts';
import { getTestDatabaseUrl, useTestDatabase } from '../test/db.ts';
import { createPostgresAttemptsRepository } from './attempts.ts';
import { createPostgresPatternsRepository } from './patterns.ts';
import type { NewSolveAttempt } from './types.ts';

const pool = useTestDatabase();
const patterns = createPostgresPatternsRepository(() => pool);
const attempts = createPostgresAttemptsRepository(() => pool);

const isoUtc = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const validInput: NewSolveAttempt = {
  attemptId: 'attempt-1',
  patternId: 1,
  solved: true,
  solveTimeMs: 1840,
  mode: 'mask',
  prompt: 'S _ A _ E',
};

async function createPattern(word = 'SLATE') {
  const pattern = await patterns.createPattern({ word, clueNote: null, tag: null });
  if (!pattern) throw new Error('Expected the pattern to be created.');
  return pattern;
}

async function waitForAdvisoryWaiter(): Promise<boolean> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const result = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count
       FROM pg_stat_activity
       WHERE datname = current_database()
         AND wait_event_type = 'Lock'
         AND wait_event = 'advisory'`,
    );
    if ((result.rows[0]?.count ?? 0) > 0) return true;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return false;
}

describe('Postgres attempts', () => {
  it('inserts a new attempt with a server id and UTC createdAt', async () => {
    const pattern = await createPattern();

    const result = await attempts.createAttempt({
      ...validInput,
      patternId: pattern.id,
      prompt: '  S _ A _ E  ',
    });

    expect(result).not.toBeNull();
    expect(result?.created).toBe(true);
    expect(result?.attempt).toMatchObject({
      id: expect.any(Number),
      attemptId: 'attempt-1',
      patternId: pattern.id,
      solved: true,
      solveTimeMs: 1840,
      mode: 'mask',
      prompt: '  S _ A _ E  ',
    });
    expect(result?.attempt.id).toBeGreaterThan(0);
    expect(result?.attempt.createdAt).toMatch(isoUtc);

    const rows = await pool.query<{ attempt_id: string; prompt: string }>(
      'SELECT attempt_id, prompt FROM solve_attempts',
    );
    expect(rows.rows).toEqual([{ attempt_id: 'attempt-1', prompt: '  S _ A _ E  ' }]);
  });

  it('returns the existing attempt for a valid repeat without looking up patternId again', async () => {
    const pattern = await createPattern();
    const first = await attempts.createAttempt({ ...validInput, patternId: pattern.id });
    if (!first) throw new Error('Expected the attempt to be created.');

    const repeat = await attempts.createAttempt({
      attemptId: 'attempt-1',
      patternId: 999999,
      solved: false,
      solveTimeMs: 10,
      mode: 'anagram',
      prompt: 'E T A L S',
    });
    const hugeRepeat = await attempts.createAttempt({
      attemptId: 'attempt-1',
      patternId: 2147483648,
      solved: false,
      solveTimeMs: 10,
      mode: 'anagram',
      prompt: 'E T A L S',
    });

    expect(repeat).toEqual({ attempt: first.attempt, created: false });
    expect(hugeRepeat).toEqual({ attempt: first.attempt, created: false });
    const count = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM solve_attempts',
    );
    expect(count.rows[0]?.count).toBe(1);
    const row = await pool.query<{ solved: boolean; mode: string }>(
      'SELECT solved, mode FROM solve_attempts WHERE attempt_id = $1',
      ['attempt-1'],
    );
    expect(row.rows).toEqual([{ solved: true, mode: 'mask' }]);
  });

  it('returns null for an unknown or out-of-int4 patternId and creates no row', async () => {
    await expect(attempts.createAttempt({ ...validInput, patternId: 999999 })).resolves.toBeNull();
    await expect(
      attempts.createAttempt({ ...validInput, attemptId: 'attempt-max-int4', patternId: 2147483647 }),
    ).resolves.toBeNull();
    await expect(
      attempts.createAttempt({ ...validInput, attemptId: 'attempt-huge', patternId: 2147483648 }),
    ).resolves.toBeNull();
    await expect(
      attempts.createAttempt({ ...validInput, attemptId: 'attempt-exponent', patternId: 1e21 }),
    ).resolves.toBeNull();

    const count = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM solve_attempts',
    );
    expect(count.rows[0]?.count).toBe(0);
  });

  it('returns null when the pattern is deleted before the attempt arrives', async () => {
    const pattern = await createPattern();
    await patterns.deletePattern(String(pattern.id));

    await expect(attempts.createAttempt({ ...validInput, patternId: pattern.id })).resolves.toBeNull();
    const count = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM solve_attempts',
    );
    expect(count.rows[0]?.count).toBe(0);
  });

  it('creates exactly one row for two concurrent requests with the same attemptId', async () => {
    const pattern = await createPattern();
    const input = { ...validInput, patternId: pattern.id };

    const results = await Promise.all([
      attempts.createAttempt(input),
      attempts.createAttempt({ ...input, solved: false, mode: 'anagram', prompt: 'E T A L S' }),
    ]);

    const created = results.filter((result) => result?.created);
    const existing = results.filter((result) => result && !result.created);
    expect(created).toHaveLength(1);
    expect(existing).toHaveLength(1);
    expect(results[0]?.attempt.id).toBe(results[1]?.attempt.id);
    expect(results[0]?.attempt.attemptId).toBe('attempt-1');

    const count = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM solve_attempts',
    );
    expect(count.rows[0]?.count).toBe(1);
  });

  it('returns an in-flight same-attemptId winner to an out-of-int4 patternId request', async () => {
    const pattern = await createPattern();
    const attemptId = 'attempt-overflow-race';
    const blocker = await pool.connect();
    let inTransaction = false;
    let repeatedPromise!: ReturnType<typeof attempts.createAttempt>;
    let observedWaiter!: boolean;

    try {
      await blocker.query('BEGIN');
      inTransaction = true;
      await blocker.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        [`solve-attempt:${attemptId}`],
      );
      await blocker.query(
        `INSERT INTO solve_attempts (attempt_id, pattern_id, solved, solve_time_ms, mode, prompt)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          attemptId,
          pattern.id,
          validInput.solved,
          validInput.solveTimeMs,
          validInput.mode,
          validInput.prompt,
        ],
      );

      repeatedPromise = attempts.createAttempt({
        ...validInput,
        attemptId,
        patternId: 2147483648,
      });
      observedWaiter = await waitForAdvisoryWaiter();
      await blocker.query('COMMIT');
      inTransaction = false;
    } finally {
      if (inTransaction) await blocker.query('ROLLBACK').catch(() => undefined);
      blocker.release();
    }

    const repeated = await repeatedPromise;

    expect(observedWaiter).toBe(true);
    expect(repeated).toMatchObject({
      created: false,
      attempt: { attemptId, patternId: pattern.id },
    });
    const rows = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM solve_attempts WHERE attempt_id = $1',
      [attemptId],
    );
    expect(rows.rows[0]?.count).toBe(1);
  });

  it('rejects a failed insert and creates no row', async () => {
    const pattern = await createPattern();

    await expect(
      attempts.createAttempt({
        ...validInput,
        patternId: pattern.id,
        prompt: null as unknown as string,
      }),
    ).rejects.toThrow();

    const count = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM solve_attempts',
    );
    expect(count.rows[0]?.count).toBe(0);
  });

  it('cascades attempt deletion when its pattern is deleted', async () => {
    const pattern = await createPattern();
    await attempts.createAttempt({ ...validInput, patternId: pattern.id });

    await expect(patterns.deletePattern(String(pattern.id))).resolves.toBe(true);

    const rows = await pool.query('SELECT id FROM solve_attempts WHERE pattern_id = $1', [
      pattern.id,
    ]);
    expect(rows.rows).toEqual([]);
  });

  it('persists attempts and idempotency across a closed and reopened pool', async () => {
    const pattern = await createPattern();

    const firstPool = createPool(getTestDatabaseUrl());
    let originalAttemptId: number | undefined;
    try {
      const firstPatterns = createPostgresPatternsRepository(() => firstPool);
      const firstAttempts = createPostgresAttemptsRepository(() => firstPool);
      const createdPattern = await firstPatterns.createPattern({
        word: 'STALE',
        clueNote: null,
        tag: null,
      });
      if (!createdPattern) throw new Error('Expected the pattern to be created.');
      const created = await firstAttempts.createAttempt({
        ...validInput,
        attemptId: 'attempt-restart',
        patternId: createdPattern.id,
      });
      expect(created?.created).toBe(true);
      originalAttemptId = created?.attempt.id;
    } finally {
      await firstPool.end();
    }

    const secondPool = createPool(getTestDatabaseUrl());
    try {
      const secondAttempts = createPostgresAttemptsRepository(() => secondPool);
      const repeat = await secondAttempts.createAttempt({
        ...validInput,
        attemptId: 'attempt-restart',
        patternId: pattern.id,
        prompt: 'E T A L S',
      });
      expect(repeat?.created).toBe(false);
      expect(repeat?.attempt.id).toBe(originalAttemptId);
      expect(repeat?.attempt.prompt).toBe('S _ A _ E');
    } finally {
      await secondPool.end();
    }
  });
});
