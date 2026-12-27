import { Pool } from 'pg';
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

  it('advances the Box Level and nextReviewAt by exact 24-hour steps on solved attempts', async () => {
    const delayHours: Record<number, number> = { 1: 24, 2: 72, 3: 168, 4: 336, 5: 720 };
    const words = ['SLATE', 'STALE', 'LEAST', 'STEAL', 'TALES'];

    for (let previousBox = 1; previousBox <= 5; previousBox += 1) {
      const pattern = await createPattern(words[previousBox - 1]);
      await pool.query('UPDATE word_patterns SET box_level = $1 WHERE id = $2', [
        previousBox,
        pattern.id,
      ]);

      const result = await attempts.createAttempt({
        attemptId: `attempt-box-${previousBox}`,
        patternId: pattern.id,
        solved: true,
        solveTimeMs: 321,
        mode: 'mask',
        prompt: 'S _ A _ E',
      });

      expect(result?.created).toBe(true);
      if (!result) throw new Error('Expected the attempt to be created.');
      const expectedBox = Math.min(5, previousBox + 1);
      const expectedNextReviewAt = new Date(
        Date.parse(result.attempt.createdAt) + delayHours[previousBox] * 60 * 60 * 1000,
      ).toISOString();

      const row = await pool.query<{ box_level: number; next_review_at: Date }>(
        'SELECT box_level, next_review_at FROM word_patterns WHERE id = $1',
        [pattern.id],
      );
      expect(row.rows[0]?.box_level).toBe(expectedBox);
      expect(row.rows[0]?.next_review_at.toISOString()).toBe(expectedNextReviewAt);
      const saved = (await patterns.listPatterns()).find(({ id }) => id === pattern.id);
      expect(saved).toMatchObject({
        boxLevel: expectedBox,
        nextReviewAt: expectedNextReviewAt,
      });
    }
  });

  it('resets any Box Level to 1 due immediately on unsolved attempts', async () => {
    const words = ['SLATE', 'STALE', 'LEAST', 'STEAL', 'TALES'];

    for (let previousBox = 1; previousBox <= 5; previousBox += 1) {
      const pattern = await createPattern(words[previousBox - 1]);
      await pool.query('UPDATE word_patterns SET box_level = $1 WHERE id = $2', [
        previousBox,
        pattern.id,
      ]);

      const result = await attempts.createAttempt({
        attemptId: `attempt-unsolved-${previousBox}`,
        patternId: pattern.id,
        solved: false,
        solveTimeMs: 42,
        mode: 'anagram',
        prompt: 'E T A L S',
      });

      expect(result?.created).toBe(true);
      if (!result) throw new Error('Expected the attempt to be created.');
      const saved = (await patterns.listPatterns()).find(({ id }) => id === pattern.id);
      expect(saved).toMatchObject({
        boxLevel: 1,
        nextReviewAt: result.attempt.createdAt,
      });
    }
  });

  it('does not let solveTimeMs affect the schedule', async () => {
    const slow = await createPattern('SLATE');
    const fast = await createPattern('STALE');

    const slowResult = await attempts.createAttempt({
      attemptId: 'attempt-slow',
      patternId: slow.id,
      solved: true,
      solveTimeMs: 600000,
      mode: 'mask',
      prompt: 'S _ A _ E',
    });
    const fastResult = await attempts.createAttempt({
      attemptId: 'attempt-fast',
      patternId: fast.id,
      solved: true,
      solveTimeMs: 0,
      mode: 'mask',
      prompt: 'S _ A _ E',
    });

    for (const [patternId, result] of [
      [slow.id, slowResult],
      [fast.id, fastResult],
    ] as const) {
      if (!result) throw new Error('Expected the attempt to be created.');
      const saved = (await patterns.listPatterns()).find(({ id }) => id === patternId);
      expect(saved).toMatchObject({
        boxLevel: 2,
        nextReviewAt: new Date(
          Date.parse(result.attempt.createdAt) + 24 * 60 * 60 * 1000,
        ).toISOString(),
      });
    }
  });

  it('leaves the schedule unchanged for a repeated attemptId or a missing pattern', async () => {
    const pattern = await createPattern('SLATE');
    const otherPattern = await createPattern('STALE');
    const first = await attempts.createAttempt({ ...validInput, patternId: pattern.id });
    expect(first?.created).toBe(true);
    const before = await patterns.listPatterns();

    const repeat = await attempts.createAttempt({
      attemptId: 'attempt-1',
      patternId: otherPattern.id,
      solved: false,
      solveTimeMs: 10,
      mode: 'anagram',
      prompt: 'E T A L S',
    });
    expect(repeat).toEqual({ attempt: first?.attempt, created: false });
    expect(await patterns.listPatterns()).toEqual(before);

    await expect(
      attempts.createAttempt({ ...validInput, attemptId: 'missing-pattern', patternId: 999999 }),
    ).resolves.toBeNull();
    await expect(
      attempts.createAttempt({
        ...validInput,
        attemptId: 'huge-pattern',
        patternId: 2147483648,
      }),
    ).resolves.toBeNull();
    expect(await patterns.listPatterns()).toEqual(before);

    await patterns.deletePattern(String(otherPattern.id));
    await expect(
      attempts.createAttempt({
        ...validInput,
        attemptId: 'deleted-pattern',
        patternId: otherPattern.id,
      }),
    ).resolves.toBeNull();
    const remaining = await patterns.listPatterns();
    expect(remaining).toEqual([before.find(({ id }) => id === pattern.id)]);
    const count = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM solve_attempts',
    );
    expect(count.rows[0]?.count).toBe(1);
  });

  it('applies two concurrent distinct attempts for the same pattern in sequence', async () => {
    const pattern = await createPattern('SLATE');

    const results = await Promise.all([
      attempts.createAttempt({
        attemptId: 'concurrent-attempt-a',
        patternId: pattern.id,
        solved: true,
        solveTimeMs: 100,
        mode: 'mask',
        prompt: 'S _ A _ E',
      }),
      attempts.createAttempt({
        attemptId: 'concurrent-attempt-b',
        patternId: pattern.id,
        solved: true,
        solveTimeMs: 200,
        mode: 'anagram',
        prompt: 'E T A L S',
      }),
    ]);

    expect(results.map((result) => result?.created)).toEqual([true, true]);
    const attemptA = results[0]?.attempt;
    const attemptB = results[1]?.attempt;
    if (!attemptA || !attemptB) throw new Error('Expected both attempts to be created.');

    const saved = (await patterns.listPatterns()).find(({ id }) => id === pattern.id);
    expect(saved?.boxLevel).toBe(3);
    const possibleNextReviewAt = [attemptA, attemptB].map((attempt) =>
      new Date(Date.parse(attempt.createdAt) + 72 * 60 * 60 * 1000).toISOString(),
    );
    expect(possibleNextReviewAt).toContain(saved?.nextReviewAt);
    const count = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM solve_attempts WHERE pattern_id = $1',
      [pattern.id],
    );
    expect(count.rows[0]?.count).toBe(2);
  });

  it('persists the review schedule across a closed and reopened pool', async () => {
    const firstPool = createPool(getTestDatabaseUrl());
    let patternId = 0;
    let firstCreatedAt: string | undefined;
    try {
      const firstPatterns = createPostgresPatternsRepository(() => firstPool);
      const firstAttempts = createPostgresAttemptsRepository(() => firstPool);
      const pattern = await firstPatterns.createPattern({ word: 'SLATE', clueNote: null, tag: null });
      if (!pattern) throw new Error('Expected the pattern to be created.');
      patternId = pattern.id;
      const attempt = await firstAttempts.createAttempt({
        ...validInput,
        attemptId: 'attempt-restart-schedule',
        patternId: pattern.id,
      });
      if (!attempt) throw new Error('Expected the attempt to be created.');
      firstCreatedAt = attempt.attempt.createdAt;
    } finally {
      await firstPool.end();
    }
    if (!firstCreatedAt) throw new Error('Expected the first attempt to be created.');

    const secondPool = createPool(getTestDatabaseUrl());
    try {
      const secondPatterns = createPostgresPatternsRepository(() => secondPool);
      const secondAttempts = createPostgresAttemptsRepository(() => secondPool);
      const saved = (await secondPatterns.listPatterns()).find(({ id }) => id === patternId);
      const expectedFirstNextReviewAt = new Date(
        Date.parse(firstCreatedAt) + 24 * 60 * 60 * 1000,
      ).toISOString();
      expect(saved).toMatchObject({
        boxLevel: 2,
        nextReviewAt: expectedFirstNextReviewAt,
      });

      const repeat = await secondAttempts.createAttempt({
        ...validInput,
        attemptId: 'attempt-restart-schedule',
        patternId: patternId,
        solved: false,
      });
      expect(repeat?.created).toBe(false);
      expect((await secondPatterns.listPatterns()).find(({ id }) => id === patternId)).toMatchObject({
        boxLevel: 2,
        nextReviewAt: expectedFirstNextReviewAt,
      });

      const second = await secondAttempts.createAttempt({
        ...validInput,
        attemptId: 'attempt-restart-second',
        patternId: patternId,
      });
      if (!second) throw new Error('Expected the second attempt to be created.');
      expect((await secondPatterns.listPatterns()).find(({ id }) => id === patternId)).toMatchObject(
        {
          boxLevel: 3,
          nextReviewAt: new Date(
            Date.parse(second.attempt.createdAt) + 72 * 60 * 60 * 1000,
          ).toISOString(),
        },
      );
    } finally {
      await secondPool.end();
    }
  });

  it('rolls back the attempt when the schedule update fails', async () => {
    const pattern = await createPattern('SLATE');
    const before = await patterns.listPatterns();

    await pool.query(
      'ALTER TABLE word_patterns ADD CONSTRAINT test_block_box_advance CHECK (box_level = 1) NOT VALID',
    );
    try {
      await expect(
        attempts.createAttempt({
          ...validInput,
          attemptId: 'attempt-schedule-failure',
          patternId: pattern.id,
          solved: true,
        }),
      ).rejects.toThrow();
    } finally {
      await pool.query('ALTER TABLE word_patterns DROP CONSTRAINT IF EXISTS test_block_box_advance');
    }

    const attemptsCount = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM solve_attempts',
    );
    expect(attemptsCount.rows[0]?.count).toBe(0);
    expect(await patterns.listPatterns()).toEqual(before);
  });

  it('uses exact 24-hour arithmetic across a DST transition in a non-UTC session timezone', async () => {
    const nyPool = new Pool({ connectionString: getTestDatabaseUrl(), max: 1 });
    const fixedAttemptTime = '2026-03-08T01:30:00-05:00';
    const expectedNextReviewAt = '2026-03-09T06:30:00.000Z';
    let fixedDefaultApplied = false;
    try {
      await nyPool.query("SET TIME ZONE 'America/New_York'");
      const timezone = await nyPool.query<{ timezone: string }>(
        "SELECT current_setting('TimeZone') AS timezone",
      );
      expect(timezone.rows[0]?.timezone).toBe('America/New_York');

      // Freeze the attempt timestamp at 01:30 local on the DST start date. A calendar-day
      // interval would land at 05:30Z (23 hours later); exact 24 hours lands at 06:30Z.
      await nyPool.query(
        `ALTER TABLE solve_attempts
         ALTER COLUMN created_at SET DEFAULT '${fixedAttemptTime}'::timestamptz`,
      );
      fixedDefaultApplied = true;

      const nyPatterns = createPostgresPatternsRepository(() => nyPool);
      const nyAttempts = createPostgresAttemptsRepository(() => nyPool);
      const pattern = await nyPatterns.createPattern({ word: 'SLATE', clueNote: null, tag: null });
      if (!pattern) throw new Error('Expected the pattern to be created.');

      const attempt = await nyAttempts.createAttempt({
        ...validInput,
        attemptId: 'attempt-new-york-dst',
        patternId: pattern.id,
        solved: true,
      });
      if (!attempt) throw new Error('Expected the attempt to be created.');

      expect(attempt.attempt.createdAt).toBe('2026-03-08T06:30:00.000Z');
      const saved = (await nyPatterns.listPatterns()).find(({ id }) => id === pattern.id);
      expect(saved).toMatchObject({
        boxLevel: 2,
        nextReviewAt: expectedNextReviewAt,
      });
      const exact = await nyPool.query<{ exact: boolean }>(
        `SELECT next_review_at = $1::timestamptz + interval '24 hours' AS exact
         FROM word_patterns
         WHERE id = $2`,
        [attempt.attempt.createdAt, pattern.id],
      );
      expect(exact.rows[0]?.exact).toBe(true);
    } finally {
      if (fixedDefaultApplied) {
        await nyPool.query('ALTER TABLE solve_attempts ALTER COLUMN created_at SET DEFAULT now()');
      }
      await nyPool.end();
    }
  });
});
