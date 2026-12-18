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
    });
    expect(created.id).toBeGreaterThan(0);
    expect(created.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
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

  it('lists patterns newest first, then by id descending', async () => {
    await pool.query(
      `INSERT INTO word_patterns (word, created_at) VALUES
         ('AT', '2026-01-01T00:00:00.000Z'),
         ('ABLE', '2026-01-03T00:00:00.000Z'),
         ('EAT', '2026-01-03T00:00:00.000Z'),
         ('TEA', '2026-01-02T00:00:00.000Z')`,
    );

    const patterns = await repository.listPatterns();

    expect(patterns.map((pattern) => pattern.word)).toEqual(['EAT', 'ABLE', 'TEA', 'AT']);
    expect(patterns.map((pattern) => pattern.length)).toEqual([3, 4, 3, 2]);
  });

  it('returns an empty list for an empty deck', async () => {
    await expect(repository.listPatterns()).resolves.toEqual([]);
  });
});
