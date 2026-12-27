import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.ts';
import type { Repository, SolveAttempt, WordPattern } from '../repositories/types.ts';
import { dictionaryWords } from '../test/dictionary.ts';
import { createFakeRepository, type FakeRepositoryOptions } from '../test/fakeRepository.ts';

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

function createTestApi(options: FakeRepositoryOptions = {}) {
  return createApp({ repository: createFakeRepository(options), dictionaryWords });
}

function expectError(
  response: { status: number; body: unknown },
  status: number,
  code: string,
) {
  expect(response.status).toBe(status);
  expect(response.body).toEqual({
    error: { code, message: expect.any(String) },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('GET /api/stats', () => {
  it('returns empty stats with status 200', async () => {
    const response = await request(createTestApi()).get('/api/stats');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      byLength: [],
      byTag: [],
      mostMissed: [],
      untaggedWords: 0,
    });
  });

  it('returns grouped, ordered and rounded stats directly without an envelope', async () => {
    const api = createTestApi({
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

    const response = await request(api).get('/api/stats');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      byLength: [
        { length: 2, attempts: 2, solved: 1, accuracy: 0.5, averageSolveTimeMs: 1000 },
        { length: 3, attempts: 3, solved: 2, accuracy: 0.667, averageSolveTimeMs: 3 },
        { length: 4, attempts: 1, solved: 0, accuracy: 0, averageSolveTimeMs: null },
      ],
      byTag: [
        { tag: 'a-tag', attempts: 2, solved: 2, accuracy: 1, averageSolveTimeMs: 3 },
        { tag: 'b-tag', attempts: 1, solved: 0, accuracy: 0, averageSolveTimeMs: null },
      ],
      mostMissed: [
        {
          patternId: 1,
          word: 'AT',
          unsolvedCount: 1,
          lastAttemptAt: '2026-01-03T00:00:00.000Z',
        },
        {
          patternId: 3,
          word: 'TEA',
          unsolvedCount: 1,
          lastAttemptAt: '2026-01-02T00:00:00.000Z',
        },
        {
          patternId: 4,
          word: 'ABLE',
          unsolvedCount: 1,
          lastAttemptAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      untaggedWords: 3,
    });
  });

  it('limits mostMissed to ten with unsolvedCount, lastAttemptAt and patternId tie-breaks', async () => {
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
    ];
    const attempts: SolveAttempt[] = [];
    let nextAttemptId = 0;
    function addAttempt(patternId: number, createdAt: string, solved = false) {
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

    addAttempt(12, '2026-01-01T00:00:00.000Z');
    addAttempt(12, '2026-01-02T00:00:00.000Z');
    addAttempt(3, '2026-01-05T00:00:00.000Z');
    addAttempt(7, '2026-01-05T00:00:00.000Z');
    for (const patternId of [1, 2, 4, 5, 6, 8, 9, 10, 11]) {
      addAttempt(patternId, '2026-01-01T00:00:00.000Z');
    }

    const api = createTestApi({
      initialPatterns: words.map((word, index) =>
        pattern({ id: index + 1, word, length: word.length }),
      ),
      initialAttempts: attempts,
    });

    const response = await request(api).get('/api/stats');

    expect(response.status).toBe(200);
    expect(response.body.mostMissed).toEqual([
      {
        patternId: 12,
        word: 'LATER',
        unsolvedCount: 2,
        lastAttemptAt: '2026-01-02T00:00:00.000Z',
      },
      {
        patternId: 3,
        word: 'TEA',
        unsolvedCount: 1,
        lastAttemptAt: '2026-01-05T00:00:00.000Z',
      },
      {
        patternId: 7,
        word: 'SLATE',
        unsolvedCount: 1,
        lastAttemptAt: '2026-01-05T00:00:00.000Z',
      },
      {
        patternId: 1,
        word: 'AT',
        unsolvedCount: 1,
        lastAttemptAt: '2026-01-01T00:00:00.000Z',
      },
      {
        patternId: 2,
        word: 'EAT',
        unsolvedCount: 1,
        lastAttemptAt: '2026-01-01T00:00:00.000Z',
      },
      {
        patternId: 4,
        word: 'ATE',
        unsolvedCount: 1,
        lastAttemptAt: '2026-01-01T00:00:00.000Z',
      },
      {
        patternId: 5,
        word: 'LATE',
        unsolvedCount: 1,
        lastAttemptAt: '2026-01-01T00:00:00.000Z',
      },
      {
        patternId: 6,
        word: 'TALE',
        unsolvedCount: 1,
        lastAttemptAt: '2026-01-01T00:00:00.000Z',
      },
      {
        patternId: 8,
        word: 'STALE',
        unsolvedCount: 1,
        lastAttemptAt: '2026-01-01T00:00:00.000Z',
      },
      {
        patternId: 9,
        word: 'LEAST',
        unsolvedCount: 1,
        lastAttemptAt: '2026-01-01T00:00:00.000Z',
      },
    ]);
  });

  it('counts untagged saved words with and without attempts', async () => {
    const api = createTestApi({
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

    const response = await request(api).get('/api/stats');

    expect(response.status).toBe(200);
    expect(response.body.untaggedWords).toBe(3);
  });

  it('removes a deleted pattern and its attempts from stats', async () => {
    const api = createTestApi({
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

    const before = await request(api).get('/api/stats');
    expect(before.body.untaggedWords).toBe(1);
    expect(before.body.mostMissed).toHaveLength(1);

    await request(api).delete('/api/patterns/1').expect(204);

    const after = await request(api).get('/api/stats');
    expect(after.status).toBe(200);
    expect(after.body).toEqual({
      byLength: [{ length: 3, attempts: 1, solved: 1, accuracy: 1, averageSolveTimeMs: 500 }],
      byTag: [{ tag: 'keep', attempts: 1, solved: 1, accuracy: 1, averageSolveTimeMs: 500 }],
      mostMissed: [],
      untaggedWords: 0,
    });
  });

  it('ignores unknown query parameters', async () => {
    const api = createTestApi({
      initialPatterns: [pattern({ id: 1, word: 'SLATE', length: 5, tag: 'a-tag' })],
      initialAttempts: [
        attempt({ id: 1, attemptId: 'a1', patternId: 1, solved: true, solveTimeMs: 400 }),
      ],
    });

    const plain = await request(api).get('/api/stats');
    const withQuery = await request(api).get(
      '/api/stats?from=2020-01-01&tag=other&unknown=1&unknown=2',
    );

    expect(withQuery.status).toBe(200);
    expect(withQuery.body).toEqual(plain.body);
  });

  it('returns 500 internal_error when the repository fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fake = createFakeRepository();
    const repository: Repository = {
      ...fake,
      async getStats() {
        throw new Error('database unavailable');
      },
    };
    const api = createApp({ repository, dictionaryWords });

    const response = await request(api).get('/api/stats');

    expectError(response, 500, 'internal_error');
  });

  it('returns 404 not_found for PATCH, DELETE, PUT and POST on /api/stats', async () => {
    const api = createTestApi();

    expectError(await request(api).patch('/api/stats'), 404, 'not_found');
    expectError(await request(api).delete('/api/stats'), 404, 'not_found');
    expectError(await request(api).put('/api/stats'), 404, 'not_found');
    expectError(await request(api).post('/api/stats'), 404, 'not_found');
  });
});
