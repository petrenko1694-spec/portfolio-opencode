import { describe, expect, it } from 'vitest';
import { useTestDatabase } from '../test/db.ts';
import { initializeDatabase, seedStarterPack, STARTER_PACK_MARKER } from './seed.ts';
import { readStarterPack, type StarterPackWord } from './starterPack.ts';

const pool = useTestDatabase();

describe('seedStarterPack', () => {
  it('seeds every Starter Pack word once, sets the marker and ignores sample attempts and timestamps', async () => {
    const entries = readStarterPack();
    const before = Date.now();

    const result = await initializeDatabase(pool);

    const after = Date.now();
    expect(result).toEqual({ seeded: true, inserted: entries.length });

    const rows = await pool.query<{
      id: number;
      word: string;
      clue_note: string | null;
      tag: string | null;
      created_at: Date;
      box_level: number;
      next_review_at: Date;
    }>(
      `SELECT id, word, clue_note, tag, created_at, box_level, next_review_at
       FROM word_patterns
       ORDER BY id`,
    );

    expect(rows.rows).toHaveLength(entries.length);
    expect(rows.rows.map(({ word, clue_note, tag }) => ({ word, clueNote: clue_note, tag }))).toEqual(
      entries,
    );
    for (const row of rows.rows) {
      expect(Number.isInteger(row.id)).toBe(true);
      expect(row.id).toBeGreaterThan(0);
      expect(row.created_at).toBeInstanceOf(Date);
      expect(row.created_at.getTime()).toBeGreaterThanOrEqual(before - 60_000);
      expect(row.created_at.getTime()).toBeLessThanOrEqual(after + 60_000);
      expect(row.box_level).toBe(1);
      expect(row.next_review_at.getTime()).toBe(row.created_at.getTime());
    }

    const marker = await pool.query<{ key: string }>(
      'SELECT key FROM app_meta WHERE key = $1',
      [STARTER_PACK_MARKER],
    );
    expect(marker.rows).toEqual([{ key: STARTER_PACK_MARKER }]);

    const attempts = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM solve_attempts',
    );
    expect(attempts.rows[0]?.count).toBe(0);
  });

  it('counts only words it actually inserts when a starter word already exists', async () => {
    const entries = readStarterPack();
    await pool.query(
      `INSERT INTO word_patterns (word, created_at, box_level, next_review_at)
       VALUES ($1, now(), 1, now())`,
      [entries[0]?.word],
    );

    const result = await seedStarterPack(pool, entries);

    expect(result).toEqual({ seeded: true, inserted: entries.length - 1 });
    const count = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM word_patterns',
    );
    expect(count.rows[0]?.count).toBe(entries.length);
  });

  it('skips when the marker is present and creates no duplicates', async () => {
    const entries = readStarterPack();
    const first = await initializeDatabase(pool);
    expect(first).toEqual({ seeded: true, inserted: entries.length });

    const second = await initializeDatabase(pool);

    expect(second).toEqual({ seeded: false });
    const count = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM word_patterns',
    );
    expect(count.rows[0]?.count).toBe(entries.length);
  });

  it('does not reseed after every saved word is deleted', async () => {
    await initializeDatabase(pool);
    await pool.query('DELETE FROM word_patterns');

    const result = await initializeDatabase(pool);

    expect(result).toEqual({ seeded: false });
    const words = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM word_patterns',
    );
    expect(words.rows[0]?.count).toBe(0);
    const marker = await pool.query('SELECT key FROM app_meta WHERE key = $1', [STARTER_PACK_MARKER]);
    expect(marker.rowCount).toBe(1);
  });

  it('rolls back inserted words and the marker when an insert fails', async () => {
    const entries = readStarterPack();
    const invalidEntries = [
      entries[0],
      { word: null, clueNote: null, tag: null },
    ] as unknown as StarterPackWord[];

    await expect(seedStarterPack(pool, invalidEntries)).rejects.toThrow();

    const words = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM word_patterns',
    );
    expect(words.rows[0]?.count).toBe(0);
    const marker = await pool.query('SELECT key FROM app_meta WHERE key = $1', [STARTER_PACK_MARKER]);
    expect(marker.rowCount).toBe(0);
  });
});
