import { describe, expect, it } from 'vitest';
import { useTestDatabase } from '../test/db.ts';
import { createPostgresPatternsRepository } from './patterns.ts';
import { createPostgresStatsRepository } from './stats.ts';

const pool = useTestDatabase();
const patternsRepository = createPostgresPatternsRepository(() => pool);
const statsRepository = createPostgresStatsRepository(() => pool);

async function insertPattern(id: number, word: string, tag: string | null) {
  await pool.query(
    `INSERT INTO word_patterns (id, word, tag, created_at, box_level, next_review_at)
     OVERRIDING SYSTEM VALUE
     VALUES ($1, $2, $3, now(), 1, now())`,
    [id, word, tag],
  );
}

async function insertAttempt(
  attemptId: string,
  patternId: number,
  solved: boolean,
  solveTimeMs: number,
  createdAt: string,
) {
  await pool.query(
    `INSERT INTO solve_attempts
       (attempt_id, pattern_id, solved, solve_time_ms, mode, prompt, created_at)
     VALUES ($1, $2, $3, $4, 'mask', 'A _', $5)`,
    [attemptId, patternId, solved, solveTimeMs, createdAt],
  );
}

describe('createPostgresStatsRepository', () => {
  it('returns empty stats for an empty database', async () => {
    await expect(statsRepository.getStats()).resolves.toEqual({
      byLength: [],
      byTag: [],
      mostMissed: [],
      untaggedWords: 0,
    });
  });

  it('groups by length and tag with ordering and half-up rounding', async () => {
    await insertPattern(1, 'SLATE', 'alpha');
    await insertPattern(2, 'AT', null);
    await insertPattern(3, 'EAT', null);
    await insertPattern(4, 'TEA', 'beta');
    await insertPattern(5, 'ABLE', null);

    await insertAttempt('p1-solved', 1, true, 40, '2026-01-01T00:00:00.000Z');
    for (let index = 1; index <= 15; index += 1) {
      await insertAttempt(`p1-miss-${index}`, 1, false, 1000, '2026-01-02T00:00:00.000Z');
    }

    await insertAttempt('p2-solved', 2, true, 1000, '2026-01-03T00:00:00.000Z');
    await insertAttempt('p2-miss', 2, false, 500, '2026-01-04T00:00:00.000Z');

    await insertAttempt('p3-solved', 3, true, 2, '2026-01-05T00:00:00.000Z');

    await insertAttempt('p4-solved', 4, true, 3, '2026-01-06T00:00:00.000Z');
    await insertAttempt('p4-miss', 4, false, 5, '2026-01-07T00:00:00.000Z');

    const stats = await statsRepository.getStats();

    expect(stats.byLength).toEqual([
      { length: 2, attempts: 2, solved: 1, accuracy: 0.5, averageSolveTimeMs: 1000 },
      { length: 3, attempts: 3, solved: 2, accuracy: 0.667, averageSolveTimeMs: 3 },
      { length: 5, attempts: 16, solved: 1, accuracy: 0.063, averageSolveTimeMs: 40 },
    ]);
    expect(stats.byTag).toEqual([
      { tag: 'alpha', attempts: 16, solved: 1, accuracy: 0.063, averageSolveTimeMs: 40 },
      { tag: 'beta', attempts: 2, solved: 1, accuracy: 0.5, averageSolveTimeMs: 3 },
    ]);
    expect(stats.untaggedWords).toBe(3);
  });

  it('orders tags by C collation, excludes untagged words and returns null average when nothing is solved', async () => {
    await insertPattern(1, 'AT', 'a-b');
    await insertPattern(2, 'EAT', 'ab');
    await insertPattern(3, 'TEA', 'b');
    await insertPattern(4, 'ABLE', null);

    await insertAttempt('a1', 1, true, 10, '2026-01-01T00:00:00.000Z');
    await insertAttempt('a2', 2, false, 20, '2026-01-02T00:00:00.000Z');
    await insertAttempt('a3', 3, true, 30, '2026-01-03T00:00:00.000Z');
    await insertAttempt('a4', 4, true, 40, '2026-01-04T00:00:00.000Z');

    const stats = await statsRepository.getStats();

    expect(stats.byTag).toEqual([
      { tag: 'a-b', attempts: 1, solved: 1, accuracy: 1, averageSolveTimeMs: 10 },
      { tag: 'ab', attempts: 1, solved: 0, accuracy: 0, averageSolveTimeMs: null },
      { tag: 'b', attempts: 1, solved: 1, accuracy: 1, averageSolveTimeMs: 30 },
    ]);
    expect(stats.byLength).toEqual([
      { length: 2, attempts: 1, solved: 1, accuracy: 1, averageSolveTimeMs: 10 },
      { length: 3, attempts: 2, solved: 1, accuracy: 0.5, averageSolveTimeMs: 30 },
      { length: 4, attempts: 1, solved: 1, accuracy: 1, averageSolveTimeMs: 40 },
    ]);
  });

  it('returns a null average and zero accuracy for a length group with only unsolved attempts', async () => {
    await insertPattern(1, 'AT', null);
    await insertPattern(2, 'EAT', 'keep');

    await insertAttempt('u1', 1, false, 400, '2026-01-01T00:00:00.000Z');
    await insertAttempt('s1', 2, true, 200, '2026-01-02T00:00:00.000Z');

    const stats = await statsRepository.getStats();

    expect(stats.byLength).toEqual([
      { length: 2, attempts: 1, solved: 0, accuracy: 0, averageSolveTimeMs: null },
      { length: 3, attempts: 1, solved: 1, accuracy: 1, averageSolveTimeMs: 200 },
    ]);
  });

  it('orders mostMissed with tie-breaks, latest attempt of any result, top-10 limit and UTC timestamps', async () => {
    const words = [
      'AT',
      'EAT',
      'TEA',
      'ATE',
      'LATE',
      'TALE',
      'SLATE',
      'STALE',
      'LEAST',
      'STEAL',
      'TALES',
      'LATER',
      'ALERT',
    ];
    for (const [index, word] of words.entries()) {
      await insertPattern(index + 1, word, null);
    }

    await insertAttempt('p1-a', 1, false, 100, '2026-01-01T00:00:00.000Z');
    await insertAttempt('p1-b', 1, false, 100, '2026-01-02T00:00:00.000Z');
    await insertAttempt('p1-c', 1, false, 100, '2026-01-05T00:00:00.000Z');

    await insertAttempt('p2-a', 2, false, 100, '2026-01-02T05:00:00+02:00');
    await insertAttempt('p2-b', 2, false, 100, '2026-01-01T00:00:00.000Z');
    await insertAttempt('p2-solved', 2, true, 100, '2026-01-10T02:00:00+02:00');

    await insertAttempt('p3-a', 3, false, 100, '2026-01-03T00:00:00.000Z');
    await insertAttempt('p3-b', 3, false, 100, '2026-01-08T00:00:00.000Z');
    await insertAttempt('p3-solved', 3, true, 100, '2026-01-01T00:00:00.000Z');

    await insertAttempt('p4-a', 4, false, 100, '2026-01-08T00:00:00.000Z');
    await insertAttempt('p4-b', 4, false, 100, '2026-01-02T00:00:00.000Z');

    for (const patternId of [5, 6, 7, 8, 9, 10, 11, 12]) {
      await insertAttempt(`p${patternId}-miss`, patternId, false, 100, '2026-01-01T00:00:00.000Z');
    }
    await insertAttempt('p13-solved', 13, true, 100, '2026-02-01T00:00:00.000Z');

    const stats = await statsRepository.getStats();

    expect(stats.mostMissed).toEqual([
      { patternId: 1, word: 'AT', unsolvedCount: 3, lastAttemptAt: '2026-01-05T00:00:00.000Z' },
      { patternId: 2, word: 'EAT', unsolvedCount: 2, lastAttemptAt: '2026-01-10T00:00:00.000Z' },
      { patternId: 3, word: 'TEA', unsolvedCount: 2, lastAttemptAt: '2026-01-08T00:00:00.000Z' },
      { patternId: 4, word: 'ATE', unsolvedCount: 2, lastAttemptAt: '2026-01-08T00:00:00.000Z' },
      { patternId: 5, word: 'LATE', unsolvedCount: 1, lastAttemptAt: '2026-01-01T00:00:00.000Z' },
      { patternId: 6, word: 'TALE', unsolvedCount: 1, lastAttemptAt: '2026-01-01T00:00:00.000Z' },
      { patternId: 7, word: 'SLATE', unsolvedCount: 1, lastAttemptAt: '2026-01-01T00:00:00.000Z' },
      { patternId: 8, word: 'STALE', unsolvedCount: 1, lastAttemptAt: '2026-01-01T00:00:00.000Z' },
      { patternId: 9, word: 'LEAST', unsolvedCount: 1, lastAttemptAt: '2026-01-01T00:00:00.000Z' },
      { patternId: 10, word: 'STEAL', unsolvedCount: 1, lastAttemptAt: '2026-01-01T00:00:00.000Z' },
    ]);
  });

  it('counts saved untagged words with and without attempts', async () => {
    await insertPattern(1, 'AT', null);
    await insertPattern(2, 'EAT', null);
    await insertPattern(3, 'TEA', null);
    await insertPattern(4, 'LATE', 'tagged');
    await insertPattern(5, 'TALE', 'tagged');

    await insertAttempt('a1', 1, true, 100, '2026-01-01T00:00:00.000Z');
    await insertAttempt('a2', 3, false, 100, '2026-01-02T00:00:00.000Z');
    await insertAttempt('a3', 4, true, 100, '2026-01-03T00:00:00.000Z');

    const stats = await statsRepository.getStats();

    expect(stats.untaggedWords).toBe(3);
  });

  it('removes a deleted pattern and its attempts from all stats', async () => {
    await insertPattern(1, 'SLATE', null);
    await insertPattern(2, 'EAT', 'keep');

    await insertAttempt('p1-miss', 1, false, 100, '2026-01-01T00:00:00.000Z');
    await insertAttempt('p1-solved', 1, true, 200, '2026-01-02T00:00:00.000Z');
    await insertAttempt('p2-solved', 2, true, 500, '2026-01-03T00:00:00.000Z');

    const before = await statsRepository.getStats();
    expect(before.byLength).toEqual([
      { length: 3, attempts: 1, solved: 1, accuracy: 1, averageSolveTimeMs: 500 },
      { length: 5, attempts: 2, solved: 1, accuracy: 0.5, averageSolveTimeMs: 200 },
    ]);
    expect(before.byTag).toEqual([
      { tag: 'keep', attempts: 1, solved: 1, accuracy: 1, averageSolveTimeMs: 500 },
    ]);
    expect(before.mostMissed).toEqual([
      { patternId: 1, word: 'SLATE', unsolvedCount: 1, lastAttemptAt: '2026-01-02T00:00:00.000Z' },
    ]);
    expect(before.untaggedWords).toBe(1);

    await expect(patternsRepository.deletePattern('1')).resolves.toBe(true);

    await expect(statsRepository.getStats()).resolves.toEqual({
      byLength: [{ length: 3, attempts: 1, solved: 1, accuracy: 1, averageSolveTimeMs: 500 }],
      byTag: [{ tag: 'keep', attempts: 1, solved: 1, accuracy: 1, averageSolveTimeMs: 500 }],
      mostMissed: [],
      untaggedWords: 0,
    });
  });
});
