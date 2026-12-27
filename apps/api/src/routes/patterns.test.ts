import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.ts';
import type { Repository, WordPattern } from '../repositories/types.ts';
import { dictionaryWords } from '../test/dictionary.ts';
import { createFakeRepository, type FakeRepositoryOptions } from '../test/fakeRepository.ts';

function createTestApi(options: FakeRepositoryOptions = {}) {
  return createApp({ repository: createFakeRepository(options), dictionaryWords });
}

function createFailingRepository(): Repository {
  return {
    async listPatterns() {
      throw new Error('database unavailable');
    },
    async createPattern() {
      throw new Error('database unavailable');
    },
    async deletePattern() {
      throw new Error('database unavailable');
    },
    async topUpDeck() {
      throw new Error('database unavailable');
    },
    async createAttempt() {
      throw new Error('database unavailable');
    },
    async getStats() {
      throw new Error('database unavailable');
    },
    async getDueQueue() {
      throw new Error('database unavailable');
    },
  };
}

function pattern(overrides: Partial<WordPattern>): WordPattern {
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

describe('GET /api/patterns', () => {
  it('returns an empty deck', async () => {
    const response = await request(createTestApi()).get('/api/patterns');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ patterns: [] });
  });

  it('lists saved patterns newest first, then by id descending', async () => {
    const api = createTestApi({
      initialPatterns: [
        pattern({ id: 1, word: 'AT', length: 2, createdAt: '2026-01-01T00:00:00.000Z' }),
        pattern({
          id: 2,
          word: 'ABLE',
          length: 4,
          clueNote: 'Able was I',
          tag: 'phrase',
          createdAt: '2026-01-03T00:00:00.000Z',
        }),
        pattern({ id: 3, word: 'EAT', length: 3, createdAt: '2026-01-03T00:00:00.000Z' }),
        pattern({ id: 4, word: 'TEA', length: 3, createdAt: '2026-01-02T00:00:00.000Z' }),
      ],
    });

    const response = await request(api).get('/api/patterns');

    expect(response.status).toBe(200);
    expect(response.body.patterns.map((saved: WordPattern) => saved.word)).toEqual([
      'EAT',
      'ABLE',
      'TEA',
      'AT',
    ]);
  });

  it('includes boxLevel and nextReviewAt on every saved pattern', async () => {
    const api = createTestApi({
      initialPatterns: [
        pattern({
          id: 1,
          word: 'SLATE',
          length: 5,
          boxLevel: 3,
          nextReviewAt: '2026-02-01T00:00:00.000Z',
        }),
      ],
    });

    const response = await request(api).get('/api/patterns');

    expect(response.status).toBe(200);
    expect(response.body.patterns).toEqual([
      {
        id: 1,
        word: 'SLATE',
        length: 5,
        clueNote: null,
        tag: null,
        createdAt: '2026-01-01T00:00:00.000Z',
        boxLevel: 3,
        nextReviewAt: '2026-02-01T00:00:00.000Z',
      },
    ]);
  });

  it('returns 500 internal_error when the repository fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const response = await request(
      createApp({ repository: createFailingRepository(), dictionaryWords }),
    ).get('/api/patterns');

    expectError(response, 500, 'internal_error');
  });
});

describe('POST /api/patterns', () => {
  it('saves a word with blank optional fields as null and a derived length', async () => {
    const response = await request(createTestApi()).post('/api/patterns').send({ word: 'slate' });

    expect(response.status).toBe(201);
    const created = response.body.pattern;
    expect(created).toEqual({
      id: 1,
      word: 'SLATE',
      length: 5,
      clueNote: null,
      tag: null,
      createdAt: expect.stringMatching(
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
      ),
      boxLevel: 1,
      nextReviewAt: expect.stringMatching(
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
      ),
    });
    expect(created.nextReviewAt).toBe(created.createdAt);
  });

  it('trims the clue note and lowercases the tag', async () => {
    const response = await request(createTestApi()).post('/api/patterns').send({
      word: '  slate ',
      clueNote: '  An anagram hub  ',
      tag: '  Anagram-Family ',
    });

    expect(response.status).toBe(201);
    expect(response.body.pattern).toMatchObject({
      word: 'SLATE',
      length: 5,
      clueNote: 'An anagram hub',
      tag: 'anagram-family',
    });
  });

  it('stores explicit null, blank and whitespace optional fields as null', async () => {
    const api = createTestApi();

    const explicitNull = await request(api)
      .post('/api/patterns')
      .send({ word: 'AT', clueNote: null, tag: null });
    const blank = await request(api)
      .post('/api/patterns')
      .send({ word: 'EAT', clueNote: '   ', tag: '\t\n' });

    expect(explicitNull.body.pattern).toMatchObject({ clueNote: null, tag: null });
    expect(blank.body.pattern).toMatchObject({ clueNote: null, tag: null });
  });

  it('ignores unknown body fields and a client-supplied id, length, createdAt, boxLevel and nextReviewAt', async () => {
    const response = await request(createTestApi()).post('/api/patterns').send({
      word: 'slate',
      id: 99,
      length: 99,
      createdAt: '2020-01-01T00:00:00.000Z',
      boxLevel: 5,
      nextReviewAt: '2020-01-01T00:00:00.000Z',
      extra: true,
    });

    expect(response.status).toBe(201);
    expect(response.body.pattern).toMatchObject({
      id: 1,
      word: 'SLATE',
      length: 5,
      boxLevel: 1,
    });
    expect(response.body.pattern.createdAt).not.toBe('2020-01-01T00:00:00.000Z');
    expect(response.body.pattern.nextReviewAt).toBe(response.body.pattern.createdAt);
    expect(response.body.pattern.nextReviewAt).not.toBe('2020-01-01T00:00:00.000Z');
  });

  it('accepts words of 2 and 15 letters', async () => {
    const api = createTestApi();

    const short = await request(api).post('/api/patterns').send({ word: 'at' });
    const long = await request(api)
      .post('/api/patterns')
      .send({ word: 'abcdefghijklmno' });

    expect(short.body.pattern).toMatchObject({ word: 'AT', length: 2 });
    expect(long.body.pattern).toMatchObject({ word: 'ABCDEFGHIJKLMNO', length: 15 });
  });

  it('returns 409 duplicate_word and creates nothing for an already saved word', async () => {
    const api = createTestApi();
    await request(api).post('/api/patterns').send({ word: 'slate' });

    const duplicate = await request(api).post('/api/patterns').send({ word: 'SLATE' });
    const deck = await request(api).get('/api/patterns');

    expectError(duplicate, 409, 'duplicate_word');
    expect(deck.body.patterns).toHaveLength(1);
  });

  it('returns one created response and one duplicate response for concurrent saves', async () => {
    const api = createTestApi();

    const responses = await Promise.all([
      request(api).post('/api/patterns').send({ word: 'SLATE' }),
      request(api).post('/api/patterns').send({ word: 'slate' }),
    ]);
    const deck = await request(api).get('/api/patterns');

    expect(responses.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect(responses.find(({ status }) => status === 409)?.body.error.code).toBe('duplicate_word');
    expect(deck.body.patterns).toHaveLength(1);
  });

  it('returns 400 invalid_word for missing, non-string or malformed words', async () => {
    const api = createTestApi();
    const bodies: object[] = [
      {},
      { word: null },
      { word: 42 },
      { word: ['SLATE'] },
      { word: '' },
      { word: '   ' },
      { word: 'A' },
      { word: 'ABCDEFGHIJKLMNOP' },
      { word: 'S LATE' },
      { word: 'SLATE1' },
      { word: 'ÉTÉ' },
    ];

    for (const body of bodies) {
      expectError(await request(api).post('/api/patterns').send(body), 400, 'invalid_word');
    }
    expect((await request(api).get('/api/patterns')).body.patterns).toEqual([]);
  });

  it('returns 400 invalid_clue_note for a non-string or overlong clue note', async () => {
    const api = createTestApi();

    for (const clueNote of [42, false, { text: 'x' }, 'x'.repeat(281), `  ${'x'.repeat(281)}  `]) {
      expectError(
        await request(api).post('/api/patterns').send({ word: 'AT', clueNote }),
        400,
        'invalid_clue_note',
      );
    }
  });

  it('accepts a clue note of exactly 280 characters after trimming', async () => {
    const clueNote = 'x'.repeat(280);
    const response = await request(createTestApi())
      .post('/api/patterns')
      .send({ word: 'AT', clueNote: `  ${clueNote}  ` });

    expect(response.status).toBe(201);
    expect(response.body.pattern.clueNote).toBe(clueNote);
  });

  it('returns 400 invalid_tag for a non-string or malformed tag', async () => {
    const api = createTestApi();
    const tags: unknown[] = [
      42,
      true,
      ['tag'],
      '-leading',
      'trailing-',
      'double--hyphen',
      'a'.repeat(31),
      'has space',
      'under_score',
      'dot.tag',
    ];

    for (const tag of tags) {
      expectError(
        await request(api).post('/api/patterns').send({ word: 'AT', tag }),
        400,
        'invalid_tag',
      );
    }
  });

  it('accepts tags of 1 to 30 letters, digits and single hyphens', async () => {
    const api = createTestApi();
    const tags = ['A', 'crosswordese', 'Vowel-Heavy-2', '123', 'a'.repeat(30)];
    const words = ['AT', 'EAT', 'TEA', 'LATE', 'TALE'];

    for (const [index, tag] of tags.entries()) {
      const response = await request(api)
        .post('/api/patterns')
        .send({ word: words[index], tag });

      expect(response.status).toBe(201);
      expect(response.body.pattern.tag).toBe(tag.toLowerCase());
    }
  });

  it('reports the first failing field in order: word, then clueNote, then tag', async () => {
    const api = createTestApi();

    expectError(
      await request(api)
        .post('/api/patterns')
        .send({ word: 'A', clueNote: 42, tag: 42 }),
      400,
      'invalid_word',
    );
    expectError(
      await request(api)
        .post('/api/patterns')
        .send({ word: 'AT', clueNote: 'x'.repeat(281), tag: 'BAD TAG' }),
      400,
      'invalid_clue_note',
    );
    expectError(
      await request(api).post('/api/patterns').send({ word: 'AT', tag: 'BAD TAG' }),
      400,
      'invalid_tag',
    );
  });

  it('returns 400 invalid_request for malformed JSON', async () => {
    const response = await request(createTestApi())
      .post('/api/patterns')
      .set('Content-Type', 'application/json')
      .send('{"word":');

    expectError(response, 400, 'invalid_request');
  });

  it('returns 400 invalid_request for a body that is not a JSON object', async () => {
    const api = createTestApi();
    const bodies = ['[]', '[1]', '["SLATE"]', '"SLATE"', 'null', '42'];

    for (const body of bodies) {
      const response = await request(api)
        .post('/api/patterns')
        .set('Content-Type', 'application/json')
        .send(body);

      expectError(response, 400, 'invalid_request');
    }
  });

  it('returns 400 invalid_request when there is no body at all', async () => {
    const response = await request(createTestApi()).post('/api/patterns');

    expectError(response, 400, 'invalid_request');
  });

  it('returns 400 invalid_request for an empty body with a JSON content type', async () => {
    const response = await request(createTestApi())
      .post('/api/patterns')
      .set('Content-Type', 'application/json')
      .send('');

    expectError(response, 400, 'invalid_request');
  });

  it('returns 400 invalid_request when the body has a non-JSON content type', async () => {
    const response = await request(createTestApi())
      .post('/api/patterns')
      .set('Content-Type', 'text/plain')
      .send('{"word":"AT"}');

    expectError(response, 400, 'invalid_request');
  });

  it('returns 413 payload_too_large and creates nothing for a body over 10 KB', async () => {
    const api = createTestApi();
    const response = await request(api)
      .post('/api/patterns')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ word: 'SLATE', clueNote: 'x'.repeat(11 * 1024) }));

    expectError(response, 413, 'payload_too_large');
    expect((await request(api).get('/api/patterns')).body.patterns).toEqual([]);
  });

  it('returns 500 internal_error when the repository fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const response = await request(
      createApp({ repository: createFailingRepository(), dictionaryWords }),
    )
      .post('/api/patterns')
      .send({ word: 'SLATE' });

    expectError(response, 500, 'internal_error');
  });
});

describe('DELETE /api/patterns/:id', () => {
  it('deletes a saved pattern and returns an empty 204 response', async () => {
    const api = createTestApi({ initialPatterns: [pattern({ id: 1, word: 'AT' })] });

    const response = await request(api).delete('/api/patterns/1');

    expect(response.status).toBe(204);
    expect(response.text).toBe('');
    expect((await request(api).get('/api/patterns')).body.patterns).toEqual([]);
  });

  it('returns 400 invalid_request for malformed IDs', async () => {
    const api = createTestApi();

    for (const id of ['0', '01', '-1', '+1', '1.0', ' 1', '1abc']) {
      expectError(await request(api).delete(`/api/patterns/${id}`), 400, 'invalid_request');
    }
  });

  it('returns 404 pattern_not_found when the ID does not exist', async () => {
    const response = await request(createTestApi()).delete('/api/patterns/1');

    expectError(response, 404, 'pattern_not_found');
  });

  it('returns 404 pattern_not_found for a valid decimal ID above the int4 range', async () => {
    const response = await request(createTestApi()).delete('/api/patterns/2147483648');

    expectError(response, 404, 'pattern_not_found');
  });

  it('returns 500 internal_error when the repository fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const response = await request(
      createApp({ repository: createFailingRepository(), dictionaryWords }),
    ).delete('/api/patterns/1');

    expectError(response, 500, 'internal_error');
  });
});
