import { describe, expect, it } from 'vitest';
import { createPool } from '../db/pool.ts';
import { getTestDatabaseUrl, useTestDatabase } from '../test/db.ts';
import { createPostgresPatternsRepository } from './patterns.ts';
import type { StarterPackWord } from './types.ts';

const pool = useTestDatabase();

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
      });
      expect(added[index]?.id).toBeGreaterThan(0);
      expect(added[index]?.createdAt).toMatch(isoUtc);
    }

    const rows = await pool.query<{ word: string }>('SELECT word FROM word_patterns');
    expect(rows.rows.map(({ word }) => word)).toHaveLength(5);
    expect(rows.rows.map(({ word }) => word)).not.toContain('LATER');
  });

  it('skips words already in the deck and stops once the deck has five words', async () => {
    await pool.query(
      `INSERT INTO word_patterns (word, clue_note, tag)
       VALUES ('SLATE', 'Existing note', 'custom'), ('ABLE', NULL, NULL)`,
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
      `INSERT INTO word_patterns (word) VALUES ('AT'), ('EAT'), ('TEA'), ('LATE'), ('TALE')`,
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
    } finally {
      await secondPool.end();
    }
  });
});
