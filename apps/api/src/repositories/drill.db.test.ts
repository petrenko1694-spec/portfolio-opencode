import { describe, expect, it } from 'vitest';
import { createPool } from '../db/pool.ts';
import { getTestDatabaseUrl, useTestDatabase } from '../test/db.ts';
import { createPostgresAttemptsRepository } from './attempts.ts';
import { createPostgresPatternsRepository } from './patterns.ts';
import type { StarterPackWord } from './types.ts';

const pool = useTestDatabase();
const attemptsRepository = createPostgresAttemptsRepository(() => pool);

const starterPack: StarterPackWord[] = [
  { word: 'SLATE', clueNote: 'Common 5-letter opener', tag: 'anagram-family' },
  { word: 'STALE', clueNote: 'No longer fresh', tag: 'anagram-family' },
  { word: 'LEAST', clueNote: 'Smallest amount', tag: null },
  { word: 'STEAL', clueNote: 'Take without permission', tag: 'starter' },
  { word: 'TALES', clueNote: 'Stories', tag: null },
  { word: 'LATER', clueNote: 'Afterwards', tag: null },
];

const isoUtc = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function repository(entries: readonly StarterPackWord[] = starterPack) {
  return createPostgresPatternsRepository(() => pool, entries);
}

describe('Postgres drill top-up', () => {
  it('inserts the first five Starter Pack words in file order into an empty deck', async () => {
    const added = await repository().topUpDeck();

    expect(added.map(({ word }) => word)).toEqual(['SLATE', 'STALE', 'LEAST', 'STEAL', 'TALES']);
    expect(added.map(({ id }) => id)).toEqual(
      [...added.map(({ id }) => id)].sort((a, b) => a - b),
    );
    for (const [index, entry] of starterPack.slice(0, 5).entries()) {
      expect(added[index]).toMatchObject({
        word: entry.word,
        length: entry.word.length,
        clueNote: entry.clueNote,
        tag: entry.tag,
        boxLevel: 1,
      });
      expect(added[index]?.id).toBeGreaterThan(0);
      expect(added[index]?.createdAt).toMatch(isoUtc);
      expect(added[index]?.nextReviewAt).toMatch(isoUtc);
      expect(added[index]?.nextReviewAt).toBe(added[index]?.createdAt);
    }

    const rows = await pool.query<{ word: string }>('SELECT word FROM word_patterns');
    expect(rows.rows.map(({ word }) => word)).toHaveLength(5);
    expect(rows.rows.map(({ word }) => word)).not.toContain('LATER');
  });

  it('skips words already in the deck and stops once the deck has five words', async () => {
    await pool.query(
      `INSERT INTO word_patterns (word, clue_note, tag, created_at, box_level, next_review_at)
       VALUES ('SLATE', 'Existing note', 'custom', now(), 1, now()), ('ABLE', NULL, NULL, now(), 1, now())`,
    );

    const added = await repository().topUpDeck();

    expect(added.map(({ word }) => word)).toEqual(['STALE', 'LEAST', 'STEAL']);
    const rows = await pool.query<{ word: string; clue_note: string | null }>(
      `SELECT word, clue_note FROM word_patterns ORDER BY word`,
    );
    expect(rows.rows.map(({ word }) => word)).toEqual(['ABLE', 'LEAST', 'SLATE', 'STALE', 'STEAL']);
    expect(rows.rows.find(({ word }) => word === 'SLATE')?.clue_note).toBe('Existing note');
  });

  it('returns an empty list and inserts nothing when the deck already has five words', async () => {
    await pool.query(
      `INSERT INTO word_patterns (word, created_at, box_level, next_review_at) VALUES
         ('AT', now(), 1, now()),
         ('EAT', now(), 1, now()),
         ('TEA', now(), 1, now()),
         ('LATE', now(), 1, now()),
         ('TALE', now(), 1, now())`,
    );

    await expect(repository().topUpDeck()).resolves.toEqual([]);
    const count = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM word_patterns',
    );
    expect(count.rows[0]?.count).toBe(5);
  });

  it('inserts every available word when the pack runs out before five', async () => {
    const added = await repository(starterPack.slice(0, 3)).topUpDeck();

    expect(added.map(({ word }) => word)).toEqual(['SLATE', 'STALE', 'LEAST']);
    const count = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM word_patterns',
    );
    expect(count.rows[0]?.count).toBe(3);
  });

  it('keeps overlapping top-ups duplicate-free and returns only each inserted row', async () => {
    const repo = repository();
    const results = await Promise.all([repo.topUpDeck(), repo.topUpDeck()]);
    const returned = results.flat();

    expect(returned).toHaveLength(5);
    expect(new Set(returned.map(({ word }) => word)).size).toBe(5);
    expect(new Set(returned.map(({ id }) => id)).size).toBe(5);
    expect(results.map((added) => added.length).sort((a, b) => a - b)).toEqual([0, 5]);

    const rows = await pool.query<{ id: number; word: string }>(
      'SELECT id, word FROM word_patterns',
    );
    expect(rows.rows).toHaveLength(5);
    const rowIds = new Set(rows.rows.map(({ id }) => id));
    expect(returned.every(({ id }) => rowIds.has(id))).toBe(true);
  });

  it('rolls back all inserted words when a later insert fails', async () => {
    const invalidPack = [
      starterPack[0],
      { word: null, clueNote: null, tag: null },
    ] as unknown as StarterPackWord[];

    await expect(repository(invalidPack).topUpDeck()).rejects.toThrow();

    const count = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM word_patterns',
    );
    expect(count.rows[0]?.count).toBe(0);
  });

  it('re-adds a deleted Starter Pack word with a new id and does not restore its attempts', async () => {
    const repo = repository();
    const first = await repo.createPattern({ word: 'SLATE', clueNote: null, tag: null });
    if (!first) throw new Error('Expected the pattern to be created.');
    await pool.query(
      `INSERT INTO solve_attempts (attempt_id, pattern_id, solved, solve_time_ms, mode, prompt)
       VALUES ('attempt-slate', $1, true, 1200, 'mask', 'S _ A _ E')`,
      [first.id],
    );

    await repo.deletePattern(String(first.id));
    const added = await repo.topUpDeck();
    const readded = added.find(({ word }) => word === 'SLATE');

    expect(readded).toBeDefined();
    expect(readded?.id).toBeGreaterThan(first.id);
    expect(readded?.clueNote).toBe('Common 5-letter opener');
    expect(readded?.boxLevel).toBe(1);
    expect(readded?.nextReviewAt).toBe(readded?.createdAt);
    const attempts = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM solve_attempts',
    );
    expect(attempts.rows[0]?.count).toBe(0);
  });

  it('persists topped-up words across a closed and reopened pool', async () => {
    const firstPool = createPool(getTestDatabaseUrl());
    try {
      const firstRepo = createPostgresPatternsRepository(() => firstPool, starterPack);
      const added = await firstRepo.topUpDeck();
      expect(added).toHaveLength(5);
    } finally {
      await firstPool.end();
    }

    const secondPool = createPool(getTestDatabaseUrl());
    try {
      const secondRepo = createPostgresPatternsRepository(() => secondPool, starterPack);
      const patterns = await secondRepo.listPatterns();
      expect(patterns.map(({ word }) => word).sort()).toEqual([
        'LEAST',
        'SLATE',
        'STALE',
        'STEAL',
        'TALES',
      ]);
      for (const pattern of patterns) {
        expect(pattern.boxLevel).toBe(1);
        expect(pattern.nextReviewAt).toBe(pattern.createdAt);
      }
      const due = await secondRepo.getDueQueue();
      expect(due.dueCount).toBe(5);
      expect(due.patterns).toHaveLength(5);
    } finally {
      await secondPool.end();
    }
  });
});

describe('Postgres due queue', () => {
  it('returns an empty queue when no words are saved', async () => {
    await expect(repository().getDueQueue()).resolves.toEqual({
      patterns: [],
      dueCount: 0,
    });
  });

  it('lists due patterns ordered by box level, next review time and id, excluding future words', async () => {
    await pool.query(
      `INSERT INTO word_patterns (id, word, created_at, box_level, next_review_at) OVERRIDING SYSTEM VALUE VALUES
         (1, 'AT', '2025-01-01T00:00:00.000Z', 2, '2026-01-01T10:00:00.000Z'),
         (2, 'EAT', '2025-01-01T00:00:00.000Z', 1, '2026-01-01T12:00:00.000Z'),
         (3, 'TEA', '2025-01-01T00:00:00.000Z', 1, '2026-01-01T11:00:00.000Z'),
         (4, 'LATE', '2025-01-01T00:00:00.000Z', 1, '2999-01-01T00:00:00.000Z'),
         (5, 'SLATE', '2025-01-01T00:00:00.000Z', 3, '2026-01-01T09:00:00.000Z'),
         (6, 'TALE', now(), 1, now())`,
    );

    const due = await repository().getDueQueue();

    expect(due.dueCount).toBe(5);
    expect(due.patterns.map(({ id }) => id)).toEqual([3, 2, 6, 1, 5]);
    expect(due.patterns[0]).toMatchObject({
      id: 3,
      word: 'TEA',
      length: 3,
      clueNote: null,
      tag: null,
      createdAt: '2025-01-01T00:00:00.000Z',
      boxLevel: 1,
      nextReviewAt: '2026-01-01T11:00:00.000Z',
    });
  });

  it('breaks complete ordering ties by ascending id regardless of insertion order', async () => {
    await pool.query(
      `INSERT INTO word_patterns (id, word, created_at, box_level, next_review_at) OVERRIDING SYSTEM VALUE VALUES
         (8, 'TALES', '2025-01-01T00:00:00.000Z', 1, '2026-01-01T11:00:00.000Z'),
         (3, 'TEA', '2025-01-01T00:00:00.000Z', 1, '2026-01-01T11:00:00.000Z'),
         (7, 'LATER', '2025-01-01T00:00:00.000Z', 1, '2026-01-01T11:00:00.000Z')`,
    );

    const due = await repository().getDueQueue();

    expect(due.dueCount).toBe(3);
    expect(due.patterns.map(({ id }) => id)).toEqual([3, 7, 8]);
  });

  it('returns at most 10 patterns and counts every due word beyond the limit', async () => {
    await pool.query(
      `INSERT INTO word_patterns (word, created_at, box_level, next_review_at)
       SELECT 'WORD' || i, '2025-01-01T00:00:00.000Z', 1,
              '2026-01-01T00:00:00.000Z'::timestamptz + (i || ' minutes')::interval
       FROM generate_series(1, 12) AS series(i)`,
    );

    const due = await repository().getDueQueue();

    expect(due.dueCount).toBe(12);
    expect(due.patterns).toHaveLength(10);
    expect(due.patterns.map(({ id }) => id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('is read-only and drops deleted words from the queue', async () => {
    const repo = repository();
    await pool.query(
      `INSERT INTO word_patterns (id, word, created_at, box_level, next_review_at) OVERRIDING SYSTEM VALUE VALUES
         (1, 'SLATE', '2026-01-01T00:00:00.000Z', 1, '2026-01-01T00:00:00.000Z'),
         (2, 'STALE', '2026-01-01T00:00:00.000Z', 2, '2026-01-02T00:00:00.000Z')`,
    );
    const before = await pool.query(
      'SELECT id, word, created_at, box_level, next_review_at FROM word_patterns ORDER BY id',
    );

    const first = await repo.getDueQueue();
    const second = await repo.getDueQueue();

    expect(second).toEqual(first);
    expect(
      (await pool.query('SELECT id, word, created_at, box_level, next_review_at FROM word_patterns ORDER BY id')).rows,
    ).toEqual(before.rows);
    expect(
      (await pool.query<{ count: number }>('SELECT count(*)::int AS count FROM solve_attempts')).rows[0]?.count,
    ).toBe(0);

    await repo.deletePattern('1');
    const afterDelete = await repo.getDueQueue();

    expect(afterDelete.dueCount).toBe(1);
    expect(afterDelete.patterns.map(({ id }) => id)).toEqual([2]);
  });

  it('drops a solved word from the queue and keeps an unsolved word due at box 1', async () => {
    const repo = repository();
    const solved = await repo.createPattern({ word: 'SLATE', clueNote: null, tag: null });
    const unsolved = await repo.createPattern({ word: 'STALE', clueNote: null, tag: null });
    if (!solved || !unsolved) throw new Error('Expected patterns to be created.');

    expect((await repo.getDueQueue()).dueCount).toBe(2);

    const solvedAttempt = await attemptsRepository.createAttempt({
      attemptId: 'solved-slate',
      patternId: solved.id,
      solved: true,
      solveTimeMs: 100,
      mode: 'mask',
      prompt: 'S _ A _ E',
    });
    expect(solvedAttempt?.created).toBe(true);
    const afterSolved = await repo.getDueQueue();
    expect(afterSolved.dueCount).toBe(1);
    expect(afterSolved.patterns.map(({ id }) => id)).toEqual([unsolved.id]);
    expect((await repo.listPatterns()).find(({ id }) => id === solved.id)).toMatchObject({
      boxLevel: 2,
    });

    const unsolvedAttempt = await attemptsRepository.createAttempt({
      attemptId: 'unsolved-stale',
      patternId: unsolved.id,
      solved: false,
      solveTimeMs: 100,
      mode: 'anagram',
      prompt: 'E T A L S',
    });
    expect(unsolvedAttempt?.created).toBe(true);
    const afterUnsolved = await repo.getDueQueue();
    expect(afterUnsolved.dueCount).toBe(1);
    expect(afterUnsolved.patterns[0]).toMatchObject({
      id: unsolved.id,
      boxLevel: 1,
      nextReviewAt: unsolvedAttempt?.attempt.createdAt,
    });
  });
});
