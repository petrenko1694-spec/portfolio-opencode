import { describe, expect, it } from 'vitest';
import type { SolveAttempt, StarterPackWord, WordPattern } from '../repositories/types.ts';
import { createFakeRepository } from './fakeRepository.ts';

function sequentialClock(...times: string[]) {
  let index = 0;
  return () => new Date(times[Math.min(index++, times.length - 1)]);
}

function pattern(overrides: Partial<WordPattern> = {}): WordPattern {
  const createdAt = overrides.createdAt ?? '2026-01-01T00:00:00.000Z';
  return {
    id: 1,
    word: 'AT',
    length: 2,
    clueNote: null,
    tag: null,
    createdAt,
    boxLevel: 1,
    nextReviewAt: createdAt,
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
      boxLevel: 1,
      nextReviewAt: '2026-01-02T03:04:05.678Z',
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
      boxLevel: 1,
      nextReviewAt: '2026-01-01T00:00:00.000Z',
    });
    for (const saved of added) {
      expect(saved.boxLevel).toBe(1);
      expect(saved.nextReviewAt).toBe(saved.createdAt);
    }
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

  it('re-adding a deleted Starter Pack word gives a new id, a fresh box 1 schedule and no attempts', async () => {
    const repository = createFakeRepository({
      starterPack: [packEntry('SLATE')],
      clock: sequentialClock(
        '2026-01-01T00:00:00.000Z',
        '2026-01-02T00:00:00.000Z',
        '2026-01-03T00:00:00.000Z',
      ),
    });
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
    expect((await repository.listPatterns())[0]?.boxLevel).toBe(2);

    await repository.deletePattern(String(first.id));
    const added = await repository.topUpDeck();

    expect(added).toHaveLength(1);
    expect(added[0]?.word).toBe('SLATE');
    expect(added[0]?.id).toBeGreaterThan(first.id);
    expect(added[0]?.boxLevel).toBe(1);
    expect(added[0]?.nextReviewAt).toBe('2026-01-03T00:00:00.000Z');
    expect(added[0]?.nextReviewAt).toBe(added[0]?.createdAt);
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

describe('createFakeRepository review schedule', () => {
  const delayHours = [24, 72, 168, 336, 720];

  it('schedules a solved attempt with exact 24-hour increments by previous box level', async () => {
    for (let previousBox = 1; previousBox <= 5; previousBox += 1) {
      const repository = createFakeRepository({
        initialPatterns: [
          pattern({
            id: 1,
            word: 'SLATE',
            length: 5,
            boxLevel: previousBox,
            nextReviewAt: '2026-03-01T00:00:00.000Z',
          }),
        ],
        clock: () => new Date('2026-03-01T12:00:00.500Z'),
      });

      const result = await repository.createAttempt({
        attemptId: `attempt-box-${previousBox}`,
        patternId: 1,
        solved: true,
        solveTimeMs: 123,
        mode: 'mask',
        prompt: 'S _ A _ E',
      });

      expect(result?.created).toBe(true);
      const saved = (await repository.listPatterns())[0];
      expect(saved?.boxLevel).toBe(Math.min(5, previousBox + 1));
      expect(saved?.nextReviewAt).toBe(
        new Date(
          Date.parse('2026-03-01T12:00:00.500Z') +
            delayHours[previousBox - 1] * 60 * 60 * 1000,
        ).toISOString(),
      );
    }
  });

  it('resets any box level to box 1 due immediately on an unsolved attempt', async () => {
    for (let previousBox = 1; previousBox <= 5; previousBox += 1) {
      const repository = createFakeRepository({
        initialPatterns: [
          pattern({
            id: 1,
            word: 'SLATE',
            length: 5,
            boxLevel: previousBox,
            nextReviewAt: '2026-04-30T00:00:00.000Z',
          }),
        ],
        clock: () => new Date('2026-03-01T12:00:00.500Z'),
      });

      const result = await repository.createAttempt({
        attemptId: `attempt-unsolved-${previousBox}`,
        patternId: 1,
        solved: false,
        solveTimeMs: 42,
        mode: 'anagram',
        prompt: 'E T A L S',
      });

      expect(result?.created).toBe(true);
      expect((await repository.listPatterns())[0]).toMatchObject({
        boxLevel: 1,
        nextReviewAt: '2026-03-01T12:00:00.500Z',
      });
    }
  });

  it('ignores solveTimeMs when scheduling', async () => {
    const schedules: WordPattern[] = [];
    for (const [index, solveTimeMs] of [0, 600000].entries()) {
      const repository = createFakeRepository({
        initialPatterns: [pattern({ boxLevel: 3 })],
        clock: () => new Date('2026-03-01T12:00:00.000Z'),
      });
      await repository.createAttempt({
        attemptId: `attempt-${index}`,
        patternId: 1,
        solved: true,
        solveTimeMs,
        mode: 'mask',
        prompt: 'A _',
      });
      const saved = (await repository.listPatterns())[0];
      if (!saved) throw new Error('Expected the pattern to exist.');
      schedules.push(saved);
    }

    expect(schedules[0]?.boxLevel).toBe(4);
    expect(schedules[0]?.nextReviewAt).toBe(schedules[1]?.nextReviewAt);
  });

  it('leaves the schedule unchanged for a repeated attemptId', async () => {
    const repository = createFakeRepository({
      initialPatterns: [pattern({ id: 1, word: 'SLATE', length: 5 })],
      clock: sequentialClock('2026-03-01T12:00:00.000Z', '2026-03-02T12:00:00.000Z'),
    });
    const first = await repository.createAttempt({
      attemptId: 'attempt-1',
      patternId: 1,
      solved: true,
      solveTimeMs: 100,
      mode: 'mask',
      prompt: 'S _ A _ E',
    });
    expect(first?.created).toBe(true);
    expect((await repository.listPatterns())[0]).toMatchObject({
      boxLevel: 2,
      nextReviewAt: '2026-03-02T12:00:00.000Z',
    });

    const repeat = await repository.createAttempt({
      attemptId: 'attempt-1',
      patternId: 999,
      solved: false,
      solveTimeMs: 50,
      mode: 'anagram',
      prompt: 'E T A L S',
    });

    expect(repeat).toEqual({ attempt: first?.attempt, created: false });
    expect((await repository.listPatterns())[0]).toMatchObject({
      boxLevel: 2,
      nextReviewAt: '2026-03-02T12:00:00.000Z',
    });
    expect(await repository.listAttempts()).toHaveLength(1);
  });

  it('leaves the schedule unchanged when the attempt pattern is unknown', async () => {
    const repository = createFakeRepository({
      initialPatterns: [
        pattern({ id: 1, boxLevel: 2, nextReviewAt: '2026-03-05T00:00:00.000Z' }),
      ],
    });
    const before = await repository.listPatterns();

    await expect(
      repository.createAttempt({
        attemptId: 'attempt-missing',
        patternId: 999,
        solved: true,
        solveTimeMs: 100,
        mode: 'mask',
        prompt: 'A _',
      }),
    ).resolves.toBeNull();
    await expect(
      repository.createAttempt({
        attemptId: 'attempt-huge',
        patternId: 2147483648,
        solved: true,
        solveTimeMs: 100,
        mode: 'mask',
        prompt: 'A _',
      }),
    ).resolves.toBeNull();

    expect(await repository.listPatterns()).toEqual(before);
    expect(await repository.listAttempts()).toEqual([]);
  });

  it('applies multiple new attempts for one pattern in sequence', async () => {
    const repository = createFakeRepository({
      initialPatterns: [pattern({ id: 1, word: 'SLATE', length: 5 })],
      clock: sequentialClock(
        '2026-03-01T00:00:00.000Z',
        '2026-03-02T00:00:00.000Z',
        '2026-03-03T00:00:00.000Z',
      ),
    });
    for (const attemptId of ['attempt-1', 'attempt-2', 'attempt-3']) {
      await repository.createAttempt({
        attemptId,
        patternId: 1,
        solved: true,
        solveTimeMs: 100,
        mode: 'mask',
        prompt: 'S _ A _ E',
      });
    }

    // Box 1 -> 2 (+24h from attempt 1), 2 -> 3 (+72h from attempt 2), 3 -> 4 (+168h from attempt 3).
    expect((await repository.listPatterns())[0]).toMatchObject({
      boxLevel: 4,
      nextReviewAt: new Date(
        Date.parse('2026-03-03T00:00:00.000Z') + 168 * 60 * 60 * 1000,
      ).toISOString(),
    });
  });
});

describe('createFakeRepository getDueQueue', () => {
  const now = new Date('2026-06-01T12:00:00.000Z');
  const clock = () => new Date(now);

  it('returns an empty queue when nothing is saved', async () => {
    const repository = createFakeRepository({ clock });

    await expect(repository.getDueQueue()).resolves.toEqual({ patterns: [], dueCount: 0 });
  });

  it('treats a word whose nextReviewAt equals the clock as due and excludes later words', async () => {
    const repository = createFakeRepository({
      clock,
      initialPatterns: [
        pattern({ id: 1, nextReviewAt: '2026-06-01T11:59:59.999Z' }),
        pattern({ id: 2, nextReviewAt: '2026-06-01T12:00:00.000Z' }),
        pattern({ id: 3, nextReviewAt: '2026-06-01T12:00:00.001Z' }),
      ],
    });

    const due = await repository.getDueQueue();

    expect(due.dueCount).toBe(2);
    expect(due.patterns.map(({ id }) => id)).toEqual([1, 2]);
  });

  it('orders due words by boxLevel, then nextReviewAt instant, then id ascending', async () => {
    const repository = createFakeRepository({
      clock,
      initialPatterns: [
        pattern({ id: 1, boxLevel: 2, nextReviewAt: '2026-06-01T10:00:00.000Z' }),
        pattern({ id: 2, boxLevel: 1, nextReviewAt: '2026-06-01T11:00:00.000Z' }),
        pattern({ id: 3, boxLevel: 1, nextReviewAt: '2026-06-01T10:00:00.000Z' }),
        pattern({ id: 4, boxLevel: 1, nextReviewAt: '2026-06-01T10:00:00.000Z' }),
        pattern({ id: 5, boxLevel: 3, nextReviewAt: '2026-06-01T09:00:00.000Z' }),
        pattern({ id: 6, boxLevel: 1, nextReviewAt: '2026-06-01T10:00:00.000+00:00' }),
      ],
    });

    const due = await repository.getDueQueue();

    expect(due.dueCount).toBe(6);
    expect(due.patterns.map(({ id }) => id)).toEqual([3, 4, 6, 2, 1, 5]);
  });

  it('returns at most 10 patterns and counts every due word beyond the limit', async () => {
    const words = [
      'AT',
      'EAT',
      'TEA',
      'ABLE',
      'LATE',
      'TALE',
      'SLATE',
      'STALE',
      'LEAST',
      'STEAL',
      'TALES',
      'LATER',
    ];
    const repository = createFakeRepository({
      clock,
      initialPatterns: words.map((word, index) =>
        pattern({
          id: index + 1,
          word,
          length: word.length,
          boxLevel: 1,
          nextReviewAt: new Date(
            now.getTime() - (words.length - index) * 60_000,
          ).toISOString(),
        }),
      ),
    });

    const due = await repository.getDueQueue();

    expect(due.dueCount).toBe(12);
    expect(due.patterns).toHaveLength(10);
    expect(due.patterns.map(({ id }) => id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('includes new words as due immediately and updates the queue after attempts and deletes', async () => {
    const repository = createFakeRepository({
      clock,
      initialPatterns: [pattern({ id: 1, word: 'SLATE', length: 5 })],
    });

    const added = await repository.createPattern({ word: 'EAT', clueNote: null, tag: null });
    if (!added) throw new Error('Expected the pattern to be created.');
    expect(added).toMatchObject({
      boxLevel: 1,
      nextReviewAt: '2026-06-01T12:00:00.000Z',
    });
    expect((await repository.getDueQueue()).dueCount).toBe(2);

    await repository.createAttempt({
      attemptId: 'solved-slate',
      patternId: 1,
      solved: true,
      solveTimeMs: 100,
      mode: 'mask',
      prompt: 'S _ A _ E',
    });
    const afterSolved = await repository.getDueQueue();
    expect(afterSolved.dueCount).toBe(1);
    expect(afterSolved.patterns.map(({ word }) => word)).toEqual(['EAT']);

    await repository.createAttempt({
      attemptId: 'unsolved-eat',
      patternId: added.id,
      solved: false,
      solveTimeMs: 100,
      mode: 'anagram',
      prompt: 'E A T',
    });
    const afterUnsolved = await repository.getDueQueue();
    expect(afterUnsolved.dueCount).toBe(1);
    expect(afterUnsolved.patterns[0]).toMatchObject({
      id: added.id,
      boxLevel: 1,
      nextReviewAt: '2026-06-01T12:00:00.000Z',
    });

    await repository.deletePattern(String(added.id));
    await expect(repository.getDueQueue()).resolves.toEqual({ patterns: [], dueCount: 0 });
  });
});

describe('createFakeRepository getStats', () => {
  it('returns empty stats for an empty repository', async () => {
    const repository = createFakeRepository();

    await expect(repository.getStats()).resolves.toEqual({
      byLength: [],
      byTag: [],
      mostMissed: [],
      untaggedWords: 0,
    });
  });

  it('groups by length and tag with ordering, rounding and untagged words included in byLength', async () => {
    const repository = createFakeRepository({
      initialPatterns: [
        pattern({ id: 1, word: 'AT', length: 2, tag: null }),
        pattern({ id: 2, word: 'EAT', length: 3, tag: 'a-tag' }),
        pattern({ id: 3, word: 'TEA', length: 3, tag: null }),
        pattern({ id: 4, word: 'ABLE', length: 4, tag: 'b-tag' }),
        pattern({ id: 5, word: 'SLATE', length: 5, tag: null }),
      ],
      initialAttempts: [
        attempt({
          id: 1,
          attemptId: 'a1',
          patternId: 1,
          solved: true,
          solveTimeMs: 1000,
          createdAt: '2026-01-01T00:00:00.000Z',
        }),
        attempt({
          id: 2,
          attemptId: 'a2',
          patternId: 1,
          solved: false,
          solveTimeMs: 700000,
          createdAt: '2026-01-03T00:00:00.000Z',
        }),
        attempt({
          id: 3,
          attemptId: 'a3',
          patternId: 2,
          solved: true,
          solveTimeMs: 2,
          createdAt: '2026-01-04T00:00:00.000Z',
        }),
        attempt({
          id: 4,
          attemptId: 'a4',
          patternId: 2,
          solved: true,
          solveTimeMs: 3,
          createdAt: '2026-01-04T00:00:00.000Z',
        }),
        attempt({
          id: 5,
          attemptId: 'a5',
          patternId: 3,
          solved: false,
          solveTimeMs: 900,
          createdAt: '2026-01-02T00:00:00.000Z',
        }),
        attempt({
          id: 6,
          attemptId: 'a6',
          patternId: 4,
          solved: false,
          solveTimeMs: 500,
          createdAt: '2026-01-01T00:00:00.000Z',
        }),
      ],
    });

    const stats = await repository.getStats();

    expect(stats.byLength).toEqual([
      { length: 2, attempts: 2, solved: 1, accuracy: 0.5, averageSolveTimeMs: 1000 },
      { length: 3, attempts: 3, solved: 2, accuracy: 0.667, averageSolveTimeMs: 3 },
      { length: 4, attempts: 1, solved: 0, accuracy: 0, averageSolveTimeMs: null },
    ]);
    expect(stats.byTag).toEqual([
      { tag: 'a-tag', attempts: 2, solved: 2, accuracy: 1, averageSolveTimeMs: 3 },
      { tag: 'b-tag', attempts: 1, solved: 0, accuracy: 0, averageSolveTimeMs: null },
    ]);
    expect(stats.untaggedWords).toBe(3);

    const again = await repository.getStats();
    expect(again).toEqual(stats);
    expect(again.byLength).not.toBe(stats.byLength);
    expect(again.byTag).not.toBe(stats.byTag);
    expect(again.mostMissed).not.toBe(stats.mostMissed);
  });

  it('orders tags by ASCII code unit and excludes untagged words from byTag', async () => {
    const repository = createFakeRepository({
      initialPatterns: [
        pattern({ id: 1, word: 'AT', length: 2, tag: 'b' }),
        pattern({ id: 2, word: 'EAT', length: 3, tag: 'ab' }),
        pattern({ id: 3, word: 'TEA', length: 3, tag: 'a-b' }),
        pattern({ id: 4, word: 'ABLE', length: 4, tag: null }),
      ],
      initialAttempts: [
        attempt({ id: 1, attemptId: 'a1', patternId: 1, solveTimeMs: 30 }),
        attempt({ id: 2, attemptId: 'a2', patternId: 2, solveTimeMs: 20 }),
        attempt({ id: 3, attemptId: 'a3', patternId: 3, solveTimeMs: 10 }),
        attempt({ id: 4, attemptId: 'a4', patternId: 4, solveTimeMs: 40 }),
      ],
    });

    const stats = await repository.getStats();

    expect(stats.byTag).toEqual([
      { tag: 'a-b', attempts: 1, solved: 1, accuracy: 1, averageSolveTimeMs: 10 },
      { tag: 'ab', attempts: 1, solved: 1, accuracy: 1, averageSolveTimeMs: 20 },
      { tag: 'b', attempts: 1, solved: 1, accuracy: 1, averageSolveTimeMs: 30 },
    ]);
    expect(stats.byLength).toEqual([
      { length: 2, attempts: 1, solved: 1, accuracy: 1, averageSolveTimeMs: 30 },
      { length: 3, attempts: 2, solved: 2, accuracy: 1, averageSolveTimeMs: 15 },
      { length: 4, attempts: 1, solved: 1, accuracy: 1, averageSolveTimeMs: 40 },
    ]);
  });

  it('orders mostMissed with tie-breaks, latest attempt of any result and a top-10 limit', async () => {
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
    const attempts: SolveAttempt[] = [];
    let nextAttemptId = 0;
    function addAttempt(patternId: number, solved: boolean, createdAt: string) {
      nextAttemptId += 1;
      attempts.push(
        attempt({
          id: nextAttemptId,
          attemptId: `attempt-${nextAttemptId}`,
          patternId,
          solved,
          createdAt,
        }),
      );
    }

    addAttempt(1, false, '2026-01-01T00:00:00.000Z');
    addAttempt(1, false, '2026-01-02T00:00:00.000Z');
    addAttempt(1, false, '2026-01-05T00:00:00.000Z');

    addAttempt(2, false, '2026-01-02T05:00:00+02:00');
    addAttempt(2, false, '2026-01-01T00:00:00.000Z');
    addAttempt(2, true, '2026-01-10T02:00:00+02:00');

    addAttempt(3, false, '2026-01-03T00:00:00.000Z');
    addAttempt(3, false, '2026-01-08T00:00:00.000Z');
    addAttempt(3, true, '2026-01-01T00:00:00.000Z');

    addAttempt(4, false, '2026-01-08T00:00:00.000Z');
    addAttempt(4, false, '2026-01-02T00:00:00.000Z');

    for (const patternId of [5, 6, 7, 8, 9, 10, 11, 12]) {
      addAttempt(patternId, false, '2026-01-01T00:00:00.000Z');
    }
    addAttempt(13, true, '2026-02-01T00:00:00.000Z');

    const repository = createFakeRepository({
      initialPatterns: words.map((word, index) =>
        pattern({ id: index + 1, word, length: word.length }),
      ),
      initialAttempts: attempts,
    });

    const stats = await repository.getStats();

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
    const repository = createFakeRepository({
      initialPatterns: [
        pattern({ id: 1, word: 'AT', length: 2, tag: null }),
        pattern({ id: 2, word: 'EAT', length: 3, tag: null }),
        pattern({ id: 3, word: 'TEA', length: 3, tag: 'tagged' }),
        pattern({ id: 4, word: 'LATE', length: 4, tag: 'tagged' }),
        pattern({ id: 5, word: 'TALE', length: 4, tag: null }),
      ],
      initialAttempts: [
        attempt({ id: 1, attemptId: 'a1', patternId: 1, solved: true }),
        attempt({ id: 2, attemptId: 'a2', patternId: 3, solved: true }),
        attempt({ id: 3, attemptId: 'a3', patternId: 5, solved: false }),
      ],
    });

    expect((await repository.getStats()).untaggedWords).toBe(3);

    await repository.createPattern({ word: 'AB', clueNote: null, tag: null });
    expect((await repository.getStats()).untaggedWords).toBe(4);
  });

  it('ignores orphan attempts that have no matching saved word', async () => {
    const repository = createFakeRepository({
      initialPatterns: [pattern({ id: 1, word: 'AT', length: 2, tag: null })],
      initialAttempts: [
        attempt({ id: 1, attemptId: 'orphan', patternId: 999, solved: false }),
      ],
    });

    await expect(repository.getStats()).resolves.toEqual({
      byLength: [],
      byTag: [],
      mostMissed: [],
      untaggedWords: 1,
    });
  });

  it('removes a deleted pattern and its attempts from stats', async () => {
    const repository = createFakeRepository({
      initialPatterns: [
        pattern({ id: 1, word: 'SLATE', length: 5, tag: null }),
        pattern({ id: 2, word: 'EAT', length: 3, tag: 'keep' }),
      ],
      initialAttempts: [
        attempt({
          id: 1,
          attemptId: 'a1',
          patternId: 1,
          solved: false,
          solveTimeMs: 100,
          createdAt: '2026-01-01T00:00:00.000Z',
        }),
        attempt({
          id: 2,
          attemptId: 'a2',
          patternId: 1,
          solved: true,
          solveTimeMs: 200,
          createdAt: '2026-01-02T00:00:00.000Z',
        }),
        attempt({
          id: 3,
          attemptId: 'a3',
          patternId: 2,
          solved: true,
          solveTimeMs: 500,
          createdAt: '2026-01-03T00:00:00.000Z',
        }),
      ],
    });

    const before = await repository.getStats();
    expect(before.byLength).toEqual([
      { length: 3, attempts: 1, solved: 1, accuracy: 1, averageSolveTimeMs: 500 },
      { length: 5, attempts: 2, solved: 1, accuracy: 0.5, averageSolveTimeMs: 200 },
    ]);
    expect(before.mostMissed).toEqual([
      { patternId: 1, word: 'SLATE', unsolvedCount: 1, lastAttemptAt: '2026-01-02T00:00:00.000Z' },
    ]);
    expect(before.untaggedWords).toBe(1);

    await expect(repository.deletePattern('1')).resolves.toBe(true);

    const after = await repository.getStats();
    expect(after).toEqual({
      byLength: [{ length: 3, attempts: 1, solved: 1, accuracy: 1, averageSolveTimeMs: 500 }],
      byTag: [{ tag: 'keep', attempts: 1, solved: 1, accuracy: 1, averageSolveTimeMs: 500 }],
      mostMissed: [],
      untaggedWords: 0,
    });
  });
});
