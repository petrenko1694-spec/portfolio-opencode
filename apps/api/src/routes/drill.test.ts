import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.ts';
import type { Repository, SolveAttempt, StarterPackWord, WordPattern } from '../repositories/types.ts';
import { dictionaryWords } from '../test/dictionary.ts';
import { createFakeRepository, type FakeRepositoryOptions } from '../test/fakeRepository.ts';

const starterPack: StarterPackWord[] = [
  { word: 'SLATE', clueNote: 'Common 5-letter opener', tag: 'anagram-family' },
  { word: 'STALE', clueNote: 'No longer fresh', tag: 'anagram-family' },
  { word: 'LEAST', clueNote: 'Smallest amount', tag: null },
  { word: 'STEAL', clueNote: 'Take without permission', tag: 'starter' },
  { word: 'TALES', clueNote: 'Stories', tag: null },
  { word: 'LATER', clueNote: 'Afterwards', tag: null },
];

function pattern(overrides: Partial<WordPattern>): WordPattern {
  const createdAt = overrides.createdAt ?? '2026-01-01T00:00:00.000Z';
  return {
    id: 1,
    word: 'SLATE',
    length: 5,
    clueNote: null,
    tag: null,
    createdAt,
    boxLevel: 1,
    nextReviewAt: createdAt,
    ...overrides,
  };
}

function attempt(overrides: Partial<SolveAttempt>): SolveAttempt {
  return {
    id: 1,
    attemptId: 'attempt-1',
    patternId: 1,
    solved: true,
    solveTimeMs: 1200,
    mode: 'mask',
    prompt: 'S _ A _ E',
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function createTestApi(options: FakeRepositoryOptions = {}) {
  const repository = createFakeRepository({ starterPack, ...options });
  return {
    api: createApp({ repository, dictionaryWords }),
    repository,
  };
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

describe('POST /api/drill/top-up', () => {
  it('inserts the first five Starter Pack words in file order into an empty deck', async () => {
    const { api, repository } = createTestApi();

    const response = await request(api).post('/api/drill/top-up');

    expect(response.status).toBe(201);
    expect(response.body.added.map((saved: WordPattern) => saved.word)).toEqual([
      'SLATE',
      'STALE',
      'LEAST',
      'STEAL',
      'TALES',
    ]);
    expect(response.body.added).toEqual(
      starterPack.slice(0, 5).map((entry, index) => ({
        id: index + 1,
        word: entry.word,
        length: entry.word.length,
        clueNote: entry.clueNote,
        tag: entry.tag,
        createdAt: expect.stringMatching(
          /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
        ),
        boxLevel: 1,
        nextReviewAt: expect.stringMatching(
          /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
        ),
      })),
    );
    for (const saved of response.body.added as WordPattern[]) {
      expect(saved.nextReviewAt).toBe(saved.createdAt);
    }
    expect(await repository.listPatterns()).toHaveLength(5);
    expect((await repository.listPatterns()).map(({ word }) => word)).not.toContain('LATER');
  });

  it('skips words already in the deck and inserts missing pack words in file order until five', async () => {
    const { api, repository } = createTestApi({
      initialPatterns: [
        pattern({ id: 1, word: 'SLATE', length: 5 }),
        pattern({ id: 2, word: 'ABLE', length: 4 }),
      ],
    });

    const response = await request(api).post('/api/drill/top-up');

    expect(response.status).toBe(201);
    expect(response.body.added.map((saved: WordPattern) => saved.word)).toEqual([
      'STALE',
      'LEAST',
      'STEAL',
    ]);
    const deck = await repository.listPatterns();
    expect(deck).toHaveLength(5);
    expect(deck.map(({ word }) => word).sort()).toEqual([
      'ABLE',
      'LEAST',
      'SLATE',
      'STALE',
      'STEAL',
    ]);
  });

  it('inserts every available word when the pack runs out before the deck reaches five', async () => {
    const shortPack = starterPack.slice(0, 2);
    const repository = createFakeRepository({ starterPack: shortPack });
    const api = createApp({ repository, dictionaryWords });

    const response = await request(api).post('/api/drill/top-up');

    expect(response.status).toBe(201);
    expect(response.body.added.map((saved: WordPattern) => saved.word)).toEqual([
      'SLATE',
      'STALE',
    ]);
    expect(await repository.listPatterns()).toHaveLength(2);
  });

  it('returns 201 { added: [] } and inserts nothing when the deck already has five words', async () => {
    const { api, repository } = createTestApi({
      initialPatterns: [
        pattern({ id: 1, word: 'AT', length: 2 }),
        pattern({ id: 2, word: 'EAT', length: 3 }),
        pattern({ id: 3, word: 'TEA', length: 3 }),
        pattern({ id: 4, word: 'LATE', length: 4 }),
        pattern({ id: 5, word: 'TALE', length: 4 }),
      ],
    });

    const response = await request(api).post('/api/drill/top-up');

    expect(response.status).toBe(201);
    expect(response.body).toEqual({ added: [] });
    expect(await repository.listPatterns()).toHaveLength(5);
  });

  // The fake resolves synchronously, so this covers sequential calls; true concurrency is
  // verified against Postgres in repositories/drill.db.test.ts.
  it('handles two top-up calls without duplicates and lists only each inserted row', async () => {
    const { api, repository } = createTestApi();

    const responses = await Promise.all([
      request(api).post('/api/drill/top-up'),
      request(api).post('/api/drill/top-up'),
    ]);
    const addedWords = responses.flatMap((response) =>
      response.body.added.map((saved: WordPattern) => saved.word),
    );

    expect(responses.map(({ status }) => status)).toEqual([201, 201]);
    expect(addedWords).toHaveLength(5);
    expect(new Set(addedWords).size).toBe(5);
    expect(responses.map((response) => response.body.added.length).sort((a, b) => a - b)).toEqual([
      0, 5,
    ]);
    expect(await repository.listPatterns()).toHaveLength(5);
  });

  it('re-adds a deleted Starter Pack word with a new id and does not restore its attempts', async () => {
    const { api, repository } = createTestApi({
      initialPatterns: [pattern({ id: 1, word: 'SLATE', length: 5 })],
      initialAttempts: [attempt({ patternId: 1 })],
    });

    await expect(request(api).delete('/api/patterns/1')).resolves.toMatchObject({ status: 204 });
    const response = await request(api).post('/api/drill/top-up');

    expect(response.status).toBe(201);
    expect(response.body.added[0]).toMatchObject({
      id: 2,
      word: 'SLATE',
      length: 5,
      clueNote: 'Common 5-letter opener',
      tag: 'anagram-family',
      boxLevel: 1,
    });
    expect(response.body.added[0].nextReviewAt).toBe(response.body.added[0].createdAt);
    expect(await repository.listAttempts()).toEqual([]);
  });

  it('ignores unknown body fields', async () => {
    const { api } = createTestApi();

    const response = await request(api).post('/api/drill/top-up').send({ extra: true });

    expect(response.status).toBe(201);
    expect(response.body.added).toHaveLength(5);
  });

  it('accepts an empty body with a JSON content type', async () => {
    const { api, repository } = createTestApi();

    const response = await request(api)
      .post('/api/drill/top-up')
      .set('Content-Type', 'application/json')
      .send();

    expect(response.status).toBe(201);
    expect(response.body.added).toHaveLength(5);
    expect(await repository.listPatterns()).toHaveLength(5);
  });

  it('returns 400 invalid_request for malformed JSON or a non-object body and inserts nothing', async () => {
    const { api, repository } = createTestApi();

    const malformed = await request(api)
      .post('/api/drill/top-up')
      .set('Content-Type', 'application/json')
      .send('{"extra":');
    expectError(malformed, 400, 'invalid_request');

    for (const body of ['[]', '[1]', '"SLATE"', 'null', '42']) {
      const response = await request(api)
        .post('/api/drill/top-up')
        .set('Content-Type', 'application/json')
        .send(body);
      expectError(response, 400, 'invalid_request');
    }

    const nonJson = await request(api)
      .post('/api/drill/top-up')
      .set('Content-Type', 'text/plain')
      .send('{"extra":true}');
    expectError(nonJson, 400, 'invalid_request');
    expect(await repository.listPatterns()).toEqual([]);
  });

  it('returns 413 payload_too_large for a body over 10 KB and inserts nothing', async () => {
    const { api, repository } = createTestApi();

    const response = await request(api)
      .post('/api/drill/top-up')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ extra: 'x'.repeat(11 * 1024) }));

    expectError(response, 413, 'payload_too_large');
    expect(await repository.listPatterns()).toEqual([]);
  });

  it('returns 500 internal_error and inserts nothing when the repository fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fake = createFakeRepository({ starterPack });
    const repository: Repository = {
      ...fake,
      async topUpDeck() {
        throw new Error('database unavailable');
      },
    };
    const api = createApp({ repository, dictionaryWords });

    const response = await request(api).post('/api/drill/top-up');

    expectError(response, 500, 'internal_error');
    expect(await repository.listPatterns()).toEqual([]);
  });
});

describe('GET /api/drill/due', () => {
  const now = new Date('2026-06-01T12:00:00.000Z');
  const clock = () => new Date(now);

  it('returns an empty due queue when no words are saved', async () => {
    const { api } = createTestApi({ clock });

    const response = await request(api).get('/api/drill/due');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ patterns: [], dueCount: 0 });
  });

  it('returns due patterns ordered by boxLevel, nextReviewAt and id, excluding future words', async () => {
    const { api } = createTestApi({
      clock,
      initialPatterns: [
        pattern({
          id: 1,
          word: 'AT',
          length: 2,
          boxLevel: 2,
          nextReviewAt: '2026-06-01T11:00:00.000Z',
        }),
        pattern({
          id: 2,
          word: 'EAT',
          length: 3,
          boxLevel: 1,
          nextReviewAt: '2026-06-01T12:00:00.000Z',
        }),
        pattern({
          id: 3,
          word: 'TEA',
          length: 3,
          boxLevel: 1,
          nextReviewAt: '2026-06-01T11:00:00.000Z',
        }),
        pattern({
          id: 4,
          word: 'LATE',
          length: 4,
          boxLevel: 1,
          nextReviewAt: '2026-06-01T12:00:00.001Z',
        }),
        pattern({
          id: 5,
          word: 'TALE',
          length: 4,
          boxLevel: 3,
          nextReviewAt: '2026-06-01T11:00:00.000Z',
        }),
        pattern({
          id: 6,
          word: 'SLATE',
          length: 5,
          boxLevel: 1,
          nextReviewAt: '2026-06-01T11:00:00.000Z',
        }),
      ],
    });

    const response = await request(api).get('/api/drill/due');

    expect(response.status).toBe(200);
    expect(response.body.dueCount).toBe(5);
    expect((response.body.patterns as WordPattern[]).map(({ id }) => id)).toEqual([
      3, 6, 2, 1, 5,
    ]);
    expect(response.body.patterns[0]).toMatchObject({
      id: 3,
      word: 'TEA',
      length: 3,
      clueNote: null,
      tag: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      boxLevel: 1,
      nextReviewAt: '2026-06-01T11:00:00.000Z',
    });
  });

  it('ignores unknown query parameters and is read-only', async () => {
    const { api, repository } = createTestApi({
      clock,
      initialPatterns: [
        pattern({ id: 1, word: 'SLATE', length: 5, nextReviewAt: '2026-06-01T11:00:00.000Z' }),
      ],
    });
    const before = await repository.listPatterns();

    const plain = await request(api).get('/api/drill/due');
    const withQuery = await request(api).get('/api/drill/due?mask=_A__T&letters=AE&extra=1');

    expect(withQuery.status).toBe(200);
    expect(withQuery.body).toEqual(plain.body);
    expect(await repository.listPatterns()).toEqual(before);
    expect(await repository.listAttempts()).toEqual([]);
  });

  it('returns at most 10 patterns and counts every due word beyond the limit', async () => {
    const words = ['AT', 'EAT', 'TEA', 'ABLE', 'LATE', 'TALE', 'SLATE', 'STALE', 'LEAST', 'STEAL', 'TALES', 'LATER'];
    const initialPatterns = words.map((word, index) =>
      pattern({
        id: index + 1,
        word,
        length: word.length,
        boxLevel: 1,
        nextReviewAt: new Date(now.getTime() - (words.length - index) * 60_000).toISOString(),
      }),
    );
    const { api } = createTestApi({ clock, initialPatterns });

    const response = await request(api).get('/api/drill/due');

    expect(response.status).toBe(200);
    expect(response.body.dueCount).toBe(12);
    expect(response.body.patterns).toHaveLength(10);
    expect((response.body.patterns as WordPattern[]).map(({ id }) => id)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ]);
  });

  it('returns 404 not_found for other methods on /api/drill/due', async () => {
    const { api } = createTestApi({ clock });

    expectError(await request(api).post('/api/drill/due'), 404, 'not_found');
    expectError(await request(api).put('/api/drill/due'), 404, 'not_found');
    expectError(await request(api).patch('/api/drill/due'), 404, 'not_found');
    expectError(await request(api).delete('/api/drill/due'), 404, 'not_found');

    const options = await request(api).options('/api/drill/due');
    expectError(options, 404, 'not_found');
    expect(options.headers['content-type']).toMatch(/application\/json/);

    const head = await request(api).head('/api/drill/due');
    expect(head.status).toBe(404);
    expect(head.headers['content-type']).toMatch(/application\/json/);
    expect(head.text).toBeUndefined();
  });

  it('returns 500 internal_error when the repository fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fake = createFakeRepository({ clock, starterPack });
    const repository: Repository = {
      ...fake,
      async getDueQueue() {
        throw new Error('database unavailable');
      },
    };
    const api = createApp({ repository, dictionaryWords });

    const response = await request(api).get('/api/drill/due');

    expectError(response, 500, 'internal_error');
  });
});
