import { describe, expect, it } from 'vitest';
import { createFakeRepository } from './fakeRepository.ts';

function sequentialClock(...times: string[]) {
  let index = 0;
  return () => new Date(times[Math.min(index++, times.length - 1)]);
}

describe('createFakeRepository', () => {
  it('creates patterns with auto-increment ids, derived length and a UTC createdAt', async () => {
    const repository = createFakeRepository({
      clock: () => new Date('2026-01-02T03:04:05.678Z'),
    });

    const pattern = await repository.createPattern({
      word: 'SLATE',
      clueNote: 'Note',
      tag: 'anagram',
    });

    expect(pattern).toEqual({
      id: 1,
      word: 'SLATE',
      length: 5,
      clueNote: 'Note',
      tag: 'anagram',
      createdAt: '2026-01-02T03:04:05.678Z',
    });
  });

  it('returns null for a duplicate word and keeps the deck unchanged', async () => {
    const repository = createFakeRepository();
    await repository.createPattern({ word: 'SLATE', clueNote: null, tag: null });

    await expect(
      repository.createPattern({ word: 'SLATE', clueNote: null, tag: null }),
    ).resolves.toBeNull();
    expect(await repository.listPatterns()).toHaveLength(1);
  });

  it('lists patterns newest first, then by id descending when timestamps match', async () => {
    const repository = createFakeRepository({
      clock: sequentialClock(
        '2026-01-01T00:00:00.000Z',
        '2026-01-03T00:00:00.000Z',
        '2026-01-03T00:00:00.000Z',
      ),
    });
    await repository.createPattern({ word: 'ABLE', clueNote: null, tag: null });
    await repository.createPattern({ word: 'AT', clueNote: null, tag: null });
    await repository.createPattern({ word: 'EAT', clueNote: null, tag: null });

    const patterns = await repository.listPatterns();

    expect(patterns.map((pattern) => pattern.id)).toEqual([3, 2, 1]);
    expect(patterns.map((pattern) => pattern.word)).toEqual(['EAT', 'AT', 'ABLE']);
  });

  it('deletes a pattern and cascades to its attempts, returning false when it is already gone', async () => {
    const repository = createFakeRepository({
      initialPatterns: [
        {
          id: 1,
          word: 'AT',
          length: 2,
          clueNote: null,
          tag: null,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 2,
          word: 'EAT',
          length: 3,
          clueNote: null,
          tag: null,
          createdAt: '2026-01-02T00:00:00.000Z',
        },
      ],
      initialAttempts: [{ patternId: 1 }, { patternId: 2 }, { patternId: 1 }],
    });

    await expect(repository.deletePattern('1')).resolves.toBe(true);
    await expect(repository.deletePattern('1')).resolves.toBe(false);
    expect((await repository.listPatterns()).map(({ id }) => id)).toEqual([2]);
    await expect(repository.listAttempts()).resolves.toEqual([{ patternId: 2 }]);
  });

  it('keeps initial patterns and continues ids after the highest one', async () => {
    const repository = createFakeRepository({
      initialPatterns: [
        {
          id: 5,
          word: 'SLATE',
          length: 5,
          clueNote: null,
          tag: null,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      clock: () => new Date('2026-01-02T00:00:00.000Z'),
    });

    const created = await repository.createPattern({ word: 'TALE', clueNote: null, tag: null });

    expect(created?.id).toBe(6);
    expect((await repository.listPatterns()).map((pattern) => pattern.word)).toEqual([
      'TALE',
      'SLATE',
    ]);
    await expect(
      repository.createPattern({ word: 'SLATE', clueNote: null, tag: null }),
    ).resolves.toBeNull();
  });
});
