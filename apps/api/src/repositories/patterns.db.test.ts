import { describe, expect, it } from 'vitest';
import { useTestDatabase } from '../test/db.ts';
import { createPostgresPatternsRepository } from './patterns.ts';

const pool = useTestDatabase();
const repository = createPostgresPatternsRepository(() => pool);

describe('createPostgresPatternsRepository', () => {
  it('creates a pattern with a server id, derived length and UTC createdAt', async () => {
    const created = await repository.createPattern({
      word: 'SLATE',
      clueNote: 'An anagram hub',
      tag: 'anagram-family',
    });

    if (!created) throw new Error('Expected the pattern to be created.');

    expect(created).toMatchObject({
      id: expect.any(Number),
      word: 'SLATE',
      length: 5,
      clueNote: 'An anagram hub',
      tag: 'anagram-family',
      boxLevel: 1,
    });
    expect(created.id).toBeGreaterThan(0);
    expect(created.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(created.nextReviewAt).toBe(created.createdAt);
  });

  it('lists the Box Level and next review time of every saved pattern', async () => {
    await pool.query(
      `INSERT INTO word_patterns (word, created_at, box_level, next_review_at) VALUES
         ('AT', '2026-01-01T00:00:00.000Z', 1, '2026-01-01T00:00:00.000Z'),
         ('SLATE', '2026-01-02T00:00:00.000Z', 3, '2026-02-01T12:30:00.500Z')`,
    );

    const patterns = await repository.listPatterns();

    expect(patterns).toEqual([
      {
        id: expect.any(Number),
        word: 'SLATE',
        length: 5,
        clueNote: null,
        tag: null,
        createdAt: '2026-01-02T00:00:00.000Z',
        boxLevel: 3,
        nextReviewAt: '2026-02-01T12:30:00.500Z',
      },
      {
        id: expect.any(Number),
        word: 'AT',
        length: 2,
        clueNote: null,
        tag: null,
        createdAt: '2026-01-01T00:00:00.000Z',
        boxLevel: 1,
        nextReviewAt: '2026-01-01T00:00:00.000Z',
      },
    ]);
  });

  it('returns null for a duplicate word and keeps exactly one row', async () => {
    const first = await repository.createPattern({ word: 'SLATE', clueNote: null, tag: null });
    const duplicate = await repository.createPattern({
      word: 'SLATE',
      clueNote: null,
      tag: null,
    });

    expect(first).not.toBeNull();
    expect(duplicate).toBeNull();
    const patterns = await repository.listPatterns();
    expect(patterns.map((pattern) => pattern.word)).toEqual(['SLATE']);
  });

  it('creates exactly one row for concurrent saves of the same word', async () => {
    const results = await Promise.all([
      repository.createPattern({ word: 'SLATE', clueNote: null, tag: null }),
      repository.createPattern({ word: 'SLATE', clueNote: 'Another note', tag: 'other' }),
    ]);
    const patterns = await repository.listPatterns();

    expect(results.filter(Boolean)).toHaveLength(1);
    expect(results.filter((pattern) => !pattern)).toHaveLength(1);
    expect(patterns.map(({ word }) => word)).toEqual(['SLATE']);
  });

  it('lists patterns newest first, then by id descending', async () => {
    await pool.query(
      `INSERT INTO word_patterns (word, created_at, box_level, next_review_at) VALUES
         ('AT', '2026-01-01T00:00:00.000Z', 1, '2026-01-01T00:00:00.000Z'),
         ('ABLE', '2026-01-03T00:00:00.000Z', 1, '2026-01-03T00:00:00.000Z'),
         ('EAT', '2026-01-03T00:00:00.000Z', 1, '2026-01-03T00:00:00.000Z'),
         ('TEA', '2026-01-02T00:00:00.000Z', 1, '2026-01-02T00:00:00.000Z')`,
    );

    const patterns = await repository.listPatterns();

    expect(patterns.map((pattern) => pattern.word)).toEqual(['EAT', 'ABLE', 'TEA', 'AT']);
    expect(patterns.map((pattern) => pattern.length)).toEqual([3, 4, 3, 2]);
  });

  it('deletes a pattern and cascades to its attempts', async () => {
    const pattern = await repository.createPattern({ word: 'SLATE', clueNote: null, tag: null });
    if (!pattern) throw new Error('Expected the pattern to be created.');

    await pool.query(
      `INSERT INTO solve_attempts (attempt_id, pattern_id, solved, solve_time_ms, mode, prompt)
       VALUES ($1, $2, true, 1200, 'mask', 'S _ A T E')`,
      ['attempt-for-slate', pattern.id],
    );

    await expect(repository.deletePattern(String(pattern.id))).resolves.toBe(true);
    await expect(repository.deletePattern(String(pattern.id))).resolves.toBe(false);
    const remaining = await pool.query('SELECT id FROM solve_attempts WHERE pattern_id = $1', [pattern.id]);
    expect(remaining.rows).toEqual([]);
  });

  it('returns exactly one successful result for two concurrent deletes', async () => {
    const pattern = await repository.createPattern({ word: 'ABLE', clueNote: null, tag: null });
    if (!pattern) throw new Error('Expected the pattern to be created.');

    const results = await Promise.all([
      repository.deletePattern(String(pattern.id)),
      repository.deletePattern(String(pattern.id)),
    ]);

    expect(results.filter(Boolean)).toHaveLength(1);
    expect(results.filter((deleted) => !deleted)).toHaveLength(1);
  });

  it('treats a positive id above the PostgreSQL int4 range as missing', async () => {
    await expect(repository.deletePattern('2147483648')).resolves.toBe(false);
  });

  it('returns an empty list for an empty deck', async () => {
    await expect(repository.listPatterns()).resolves.toEqual([]);
  });
});
