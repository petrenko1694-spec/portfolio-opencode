import { describe, expect, it } from 'vitest';
import type { SolveAttempt, StarterPackWord, WordPattern } from '../repositories/types.ts';
import { createFakeRepository } from './fakeRepository.ts';

function sequentialClock(...times: string[]) {
  let index = 0;
  return () => new Date(times[Math.min(index++, times.length - 1)]);
}

function pattern(overrides: Partial<WordPattern> = {}): WordPattern {
  return {
    id: 1,
    word: 'AT',
    length: 2,
    clueNote: null,
    tag: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function attempt(overrides: Partial<SolveAttempt> = {}): SolveAttempt {
  return {
    id: 1,
    attemptId: 'attempt-1',
    patternId: 1,
    solved: true,
    solveTimeMs: 1200,
    mode: 'mask',
    prompt: 'A _',
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function packEntry(word: string): StarterPackWord {
  return { word, clueNote: `${word} note`, tag: 'starter' };
}

describe('createFakeRepository', () => {
  it('creates patterns with auto-increment ids, derived length and a UTC createdAt', async () => {
    const repository = createFakeRepository({
      clock: () => new Date('2026-01-02T03:04:05.678Z'),
    });

    const created = await repository.createPattern({
      word: 'SLATE',
      clueNote: 'Note',
      tag: 'anagram',
    });

    expect(created).toEqual({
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

    expect(patterns.map((saved) => saved.id)).toEqual([3, 2, 1]);
    expect(patterns.map((saved) => saved.word)).toEqual(['EAT', 'AT', 'ABLE']);
  });

  it('deletes a pattern and cascades to its attempts, returning false when it is already gone', async () => {
    const repository = createFakeRepository({
      initialPatterns: [
        pattern({ id: 1, word: 'AT', length: 2 }),
        pattern({ id: 2, word: 'EAT', length: 3, createdAt: '2026-01-02T00:00:00.000Z' }),
      ],
      initialAttempts: [
        attempt({ id: 1, attemptId: 'attempt-1', patternId: 1 }),
        attempt({ id: 2, attemptId: 'attempt-2', patternId: 2 }),
        attempt({ id: 3, attemptId: 'attempt-3', patternId: 1 }),
      ],
    });

    await expect(repository.deletePattern('1')).resolves.toBe(true);
    await expect(repository.deletePattern('1')).resolves.toBe(false);
    expect((await repository.listPatterns()).map(({ id }) => id)).toEqual([2]);
    await expect(repository.listAttempts()).resolves.toEqual([
      attempt({ id: 2, attemptId: 'attempt-2', patternId: 2 }),
    ]);
  });

  it('keeps initial patterns and continues ids after the highest one', async () => {
    const repository = createFakeRepository({
      initialPatterns: [
        pattern({
          id: 5,
          word: 'SLATE',
          length: 5,
          createdAt: '2026-01-01T00:00:00.000Z',
        }),
      ],
      clock: () => new Date('2026-01-02T00:00:00.000Z'),
    });

    const created = await repository.createPattern({ word: 'TALE', clueNote: null, tag: null });

    expect(created?.id).toBe(6);
    expect((await repository.listPatterns()).map((saved) => saved.word)).toEqual([
      'TALE',
      'SLATE',
    ]);
    await expect(
      repository.createPattern({ word: 'SLATE', clueNote: null, tag: null }),
    ).resolves.toBeNull();
  });
});

describe('createFakeRepository topUpDeck', () => {
  it('tops up an empty deck with the first five Starter Pack words in file order', async () => {
    const starterPack = ['SLATE', 'STALE', 'LEAST', 'STEAL', 'TALES', 'LATER'].map(packEntry);
    const repository = createFakeRepository({
      starterPack,
      clock: sequentialClock(
        '2026-01-01T00:00:00.000Z',
        '2026-01-02T00:00:00.000Z',
        '2026-01-03T00:00:00.000Z',
        '2026-01-04T00:00:00.000Z',
        '2026-01-05T00:00:00.000Z',
      ),
    });

    const added = await repository.topUpDeck();

    expect(added.map(({ word }) => word)).toEqual(['SLATE', 'STALE', 'LEAST', 'STEAL', 'TALES']);
    expect(added.map(({ id }) => id)).toEqual([1, 2, 3, 4, 5]);
    expect(added[0]).toMatchObject({
      word: 'SLATE',
      length: 5,
      clueNote: 'SLATE note',
      tag: 'starter',
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    expect((await repository.listPatterns()).map(({ word }) => word)).toEqual([
      'TALES',
      'STEAL',
      'LEAST',
      'STALE',
      'SLATE',
    ]);
  });

  it('skips words already in the deck and stops once the deck has five words', async () => {
    const starterPack = ['SLATE', 'STALE', 'LEAST', 'STEAL', 'TALES', 'LATER'].map(packEntry);
    const repository = createFakeRepository({
      initialPatterns: [
        pattern({ id: 1, word: 'SLATE', length: 5 }),
        pattern({ id: 2, word: 'ABLE', length: 4 }),
      ],
      starterPack,
    });

    const added = await repository.topUpDeck();

    expect(added.map(({ word }) => word)).toEqual(['STALE', 'LEAST', 'STEAL']);
    expect((await repository.listPatterns()).map(({ word }) => word).sort()).toEqual(
      ['ABLE', 'LEAST', 'SLATE', 'STALE', 'STEAL'],
    );
  });

  it('returns an empty list and inserts nothing when the deck already has five words', async () => {
    const repository = createFakeRepository({
      initialPatterns: [
        pattern({ id: 1, word: 'AT', length: 2 }),
        pattern({ id: 2, word: 'EAT', length: 3 }),
        pattern({ id: 3, word: 'TEA', length: 3 }),
        pattern({ id: 4, word: 'LATE', length: 4 }),
        pattern({ id: 5, word: 'TALE', length: 4 }),
      ],
      starterPack: ['SLATE', 'STALE'].map(packEntry),
    });

    await expect(repository.topUpDeck()).resolves.toEqual([]);
    expect(await repository.listPatterns()).toHaveLength(5);
  });

  it('returns only the available words when the pack runs out before five', async () => {
    const repository = createFakeRepository({
      initialPatterns: [pattern({ id: 1, word: 'SLATE', length: 5 })],
      starterPack: ['SLATE', 'STALE', 'LEAST'].map(packEntry),
    });

    const added = await repository.topUpDeck();

    expect(added.map(({ word }) => word)).toEqual(['STALE', 'LEAST']);
    expect(await repository.listPatterns()).toHaveLength(3);
  });

  it('keeps overlapping top-ups duplicate-free and returns only each inserted row', async () => {
    const starterPack = ['SLATE', 'STALE', 'LEAST', 'STEAL', 'TALES', 'LATER'].map(packEntry);
    const repository = createFakeRepository({ starterPack });

    const results = await Promise.all([repository.topUpDeck(), repository.topUpDeck()]);
    const returnedWords = results.flatMap((added) => added.map(({ word }) => word));

    expect(returnedWords).toHaveLength(5);
    expect(new Set(returnedWords).size).toBe(5);
    expect(results.map((added) => added.length).sort((a, b) => a - b)).toEqual([0, 5]);
    expect(await repository.listPatterns()).toHaveLength(5);
  });

  it('re-adding a deleted Starter Pack word gives a new id and does not restore attempts', async () => {
    const repository = createFakeRepository({ starterPack: [packEntry('SLATE')] });
    const first = await repository.createPattern({ word: 'SLATE', clueNote: null, tag: null });
    if (!first) throw new Error('Expected the pattern to be created.');
    await repository.createAttempt({
      attemptId: 'attempt-1',
      patternId: first.id,
      solved: true,
      solveTimeMs: 500,
      mode: 'mask',
      prompt: 'S _ A _ E',
    });

    await repository.deletePattern(String(first.id));
    const added = await repository.topUpDeck();

    expect(added).toHaveLength(1);
    expect(added[0]?.word).toBe('SLATE');
    expect(added[0]?.id).toBeGreaterThan(first.id);
    expect(await repository.listAttempts()).toEqual([]);
  });
});

describe('createFakeRepository createAttempt', () => {
  it('creates an attempt with a server id and UTC createdAt', async () => {
    const repository = createFakeRepository({
      initialPatterns: [pattern({ id: 1, word: 'SLATE', length: 5 })],
      clock: () => new Date('2026-02-03T04:05:06.789Z'),
    });

    const result = await repository.createAttempt({
      attemptId: 'attempt-1',
      patternId: 1,
      solved: true,
      solveTimeMs: 1840,
      mode: 'anagram',
      prompt: 'E T A L S',
    });

    expect(result).toEqual({
      created: true,
      attempt: {
        id: 1,
        attemptId: 'attempt-1',
        patternId: 1,
        solved: true,
        solveTimeMs: 1840,
        mode: 'anagram',
        prompt: 'E T A L S',
        createdAt: '2026-02-03T04:05:06.789Z',
      },
    });
    await expect(repository.listAttempts()).resolves.toEqual([result?.attempt]);
  });

  it('returns an existing attempt for a repeated attemptId before checking patternId', async () => {
    const repository = createFakeRepository({
      initialPatterns: [pattern({ id: 1, word: 'SLATE', length: 5 })],
      clock: () => new Date('2026-02-03T04:05:06.789Z'),
    });
    const first = await repository.createAttempt({
      attemptId: 'attempt-1',
      patternId: 1,
      solved: true,
      solveTimeMs: 1840,
      mode: 'mask',
      prompt: 'S _ A _ E',
    });
    if (!first) throw new Error('Expected the attempt to be created.');

    const repeat = await repository.createAttempt({
      attemptId: 'attempt-1',
      patternId: 999,
      solved: false,
      solveTimeMs: 50,
      mode: 'anagram',
      prompt: 'E T A L S',
    });

    expect(repeat).toEqual({ attempt: first.attempt, created: false });
    expect(await repository.listAttempts()).toHaveLength(1);
  });

  it('returns null for an unknown patternId and creates nothing', async () => {
    const repository = createFakeRepository();

    await expect(
      repository.createAttempt({
        attemptId: 'attempt-1',
        patternId: 99,
        solved: true,
        solveTimeMs: 100,
        mode: 'mask',
        prompt: 'S _ A _ E',
      }),
    ).resolves.toBeNull();
    await expect(
      repository.createAttempt({
        attemptId: 'attempt-huge',
        patternId: 2147483648,
        solved: true,
        solveTimeMs: 100,
        mode: 'mask',
        prompt: 'S _ A _ E',
      }),
    ).resolves.toBeNull();
    await expect(repository.listAttempts()).resolves.toEqual([]);
  });

  it('treats patternId above int4 as missing even when a fake pattern has that id', async () => {
    const repository = createFakeRepository({
      initialPatterns: [pattern({ id: 2147483648, word: 'SLATE', length: 5 })],
    });

    await expect(
      repository.createAttempt({
        attemptId: 'attempt-huge',
        patternId: 2147483648,
        solved: true,
        solveTimeMs: 100,
        mode: 'mask',
        prompt: 'S _ A _ E',
      }),
    ).resolves.toBeNull();
    await expect(repository.listAttempts()).resolves.toEqual([]);
  });

  it('returns the existing attempt for a repeated attemptId even when patternId exceeds int4', async () => {
    const repository = createFakeRepository({
      initialPatterns: [pattern({ id: 1, word: 'SLATE', length: 5 })],
      clock: () => new Date('2026-02-03T04:05:06.789Z'),
    });
    const first = await repository.createAttempt({
      attemptId: 'attempt-1',
      patternId: 1,
      solved: true,
      solveTimeMs: 1840,
      mode: 'mask',
      prompt: 'S _ A _ E',
    });
    if (!first) throw new Error('Expected the attempt to be created.');

    const repeat = await repository.createAttempt({
      attemptId: 'attempt-1',
      patternId: 2147483648,
      solved: false,
      solveTimeMs: 50,
      mode: 'anagram',
      prompt: 'E T A L S',
    });

    expect(repeat).toEqual({ attempt: first.attempt, created: false });
    expect(await repository.listAttempts()).toHaveLength(1);
  });

  it('creates exactly one row for concurrent requests with the same attemptId', async () => {
    const repository = createFakeRepository({
      initialPatterns: [pattern({ id: 1, word: 'SLATE', length: 5 })],
    });
    const input = {
      attemptId: 'attempt-1',
      patternId: 1,
      solved: true,
      solveTimeMs: 1840,
      mode: 'mask' as const,
      prompt: 'S _ A _ E',
    };

    const results = await Promise.all([
      repository.createAttempt(input),
      repository.createAttempt(input),
    ]);

    expect(results.filter((result) => result?.created)).toHaveLength(1);
    expect(results.filter((result) => result && !result.created)).toHaveLength(1);
    expect(results[0]?.attempt.id).toBe(results[1]?.attempt.id);
    expect(await repository.listAttempts()).toHaveLength(1);
  });
});
