import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.ts';
import type { Repository, SolveAttempt, WordPattern } from '../repositories/types.ts';
import { dictionaryWords } from '../test/dictionary.ts';
import { createFakeRepository, type FakeRepositoryOptions } from '../test/fakeRepository.ts';

const validBody = {
  attemptId: 'attempt-1',
  patternId: 1,
  solved: true,
  solveTimeMs: 1840,
  mode: 'mask',
  prompt: 'S _ A _ E',
};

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

function storedAttempt(overrides: Partial<SolveAttempt> = {}): SolveAttempt {
  return {
    id: 1,
    attemptId: 'attempt-1',
    patternId: 1,
    solved: true,
    solveTimeMs: 1840,
    mode: 'mask',
    prompt: 'S _ A _ E',
    createdAt: '2026-02-03T04:05:06.789Z',
    ...overrides,
  };
}

function createTestApi(options: FakeRepositoryOptions = {}) {
  const repository = createFakeRepository({
    initialPatterns: [pattern({})],
    ...options,
  });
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

describe('POST /api/attempts', () => {
  it('creates a new attempt with a server id and UTC createdAt, ignoring unknown fields', async () => {
    const { api, repository } = createTestApi();

    const response = await request(api)
      .post('/api/attempts')
      .send({
        ...validBody,
        prompt: '  S _ A _ E  ',
        id: 99,
        createdAt: '2020-01-01T00:00:00.000Z',
        extra: true,
      });

    expect(response.status).toBe(201);
    expect(response.body).toEqual({
      attempt: {
        id: 1,
        attemptId: 'attempt-1',
        patternId: 1,
        solved: true,
        solveTimeMs: 1840,
        mode: 'mask',
        prompt: '  S _ A _ E  ',
        createdAt: expect.stringMatching(
          /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
        ),
      },
    });
    expect(await repository.listAttempts()).toEqual([response.body.attempt]);
  });

  it('updates the pattern schedule on a new attempt and leaves it unchanged on a repeated attemptId', async () => {
    const attemptTime = '2026-02-03T04:05:06.789Z';
    const { api, repository } = createTestApi({
      clock: () => new Date(attemptTime),
    });

    const first = await request(api).post('/api/attempts').send(validBody);
    expect(first.status).toBe(201);
    const afterSolved = (await repository.listPatterns())[0];
    expect(afterSolved).toMatchObject({
      boxLevel: 2,
      nextReviewAt: '2026-02-04T04:05:06.789Z',
    });

    const repeated = await request(api).post('/api/attempts').send({
      ...validBody,
      patternId: 999,
      solved: false,
      prompt: 'E T A L S',
    });
    expect(repeated.status).toBe(200);
    const afterRepeat = (await repository.listPatterns())[0];
    expect(afterRepeat).toMatchObject({
      boxLevel: afterSolved?.boxLevel,
      nextReviewAt: afterSolved?.nextReviewAt,
    });

    const unsolved = await request(api).post('/api/attempts').send({
      ...validBody,
      attemptId: 'attempt-2',
      solved: false,
    });
    expect(unsolved.status).toBe(201);
    const afterUnsolved = (await repository.listPatterns())[0];
    expect(afterUnsolved).toMatchObject({
      boxLevel: 1,
      nextReviewAt: unsolved.body.attempt.createdAt,
    });
  });

  it('leaves the schedule unchanged when an attempt is invalid or its pattern is missing', async () => {
    const { api, repository } = createTestApi();
    const before = await repository.listPatterns();

    expectError(
      await request(api).post('/api/attempts').send({ ...validBody, solved: 'yes' }),
      400,
      'invalid_attempt',
    );
    expectError(
      await request(api).post('/api/attempts').send({ ...validBody, patternId: 999 }),
      404,
      'pattern_not_found',
    );

    expect(await repository.listPatterns()).toEqual(before);
    expect(await repository.listAttempts()).toEqual([]);
  });

  it('returns 200 with the existing attempt for a valid repeated attemptId, even with different fields', async () => {
    const { api, repository } = createTestApi({
      initialPatterns: [pattern({ id: 1 }), pattern({ id: 2, word: 'STALE' })],
      initialAttempts: [storedAttempt({ id: 1, patternId: 1 })],
    });

    const response = await request(api)
      .post('/api/attempts')
      .send({
        attemptId: 'attempt-1',
        patternId: 999,
        solved: false,
        solveTimeMs: 50,
        mode: 'anagram',
        prompt: 'E T A L S',
      });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ attempt: storedAttempt({ id: 1, patternId: 1 }) });
    expect(await repository.listAttempts()).toEqual([storedAttempt({ id: 1, patternId: 1 })]);
  });

  it('returns 200 with the existing attempt for a valid repeated attemptId even with patternId above int4', async () => {
    const { api, repository } = createTestApi({
      initialAttempts: [storedAttempt({ id: 1, patternId: 1 })],
    });

    const response = await request(api)
      .post('/api/attempts')
      .send({ ...validBody, patternId: 2147483648, solved: false, mode: 'anagram', prompt: 'E T A L S' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ attempt: storedAttempt({ id: 1, patternId: 1 }) });
    expect(await repository.listAttempts()).toEqual([storedAttempt({ id: 1, patternId: 1 })]);
  });

  it('validates before looking up a repeated attemptId', async () => {
    const { api, repository } = createTestApi({
      initialAttempts: [storedAttempt()],
    });

    expectError(
      await request(api).post('/api/attempts').send({ ...validBody, solved: undefined }),
      400,
      'invalid_attempt',
    );
    expectError(
      await request(api)
        .post('/api/attempts')
        .set('Content-Type', 'application/json')
        .send('{"attemptId":'),
      400,
      'invalid_request',
    );
    expectError(
      await request(api)
        .post('/api/attempts')
        .set('Content-Type', 'application/json')
        .send('[]'),
      400,
      'invalid_request',
    );
    expect(await repository.listAttempts()).toEqual([storedAttempt()]);
  });

  it('accepts attemptIds of 1 and 64 allowed characters and rejects invalid ones', async () => {
    const { api, repository } = createTestApi();
    const longest = `A${'b-9'.repeat(21)}`;

    const short = await request(api)
      .post('/api/attempts')
      .send({ ...validBody, attemptId: 'a' });
    const long = await request(api)
      .post('/api/attempts')
      .send({ ...validBody, attemptId: longest });

    expect(short.status).toBe(201);
    expect(long.status).toBe(201);
    expect((await repository.listAttempts()).map(({ attemptId }) => attemptId)).toEqual([
      'a',
      longest,
    ]);

    const invalidIds: unknown[] = [
      undefined,
      null,
      42,
      '',
      'a'.repeat(65),
      'has space',
      'under_score',
      'dot.id',
      'attempt-1\n',
      'é',
    ];
    for (const attemptId of invalidIds) {
      expectError(
        await request(api).post('/api/attempts').send({ ...validBody, attemptId }),
        400,
        'invalid_attempt',
      );
    }
  });

  it('rejects non-integer or non-positive patternIds and returns 404 for unknown positive integers', async () => {
    const { api, repository } = createTestApi();

    for (const patternId of [undefined, null, 0, -1, 1.5, '1', true]) {
      expectError(
        await request(api).post('/api/attempts').send({ ...validBody, patternId }),
        400,
        'invalid_attempt',
      );
    }
    expectError(
      await request(api).post('/api/attempts').send({ ...validBody, patternId: 999 }),
      404,
      'pattern_not_found',
    );
    expectError(
      await request(api).post('/api/attempts').send({ ...validBody, patternId: 2147483648 }),
      404,
      'pattern_not_found',
    );
    for (const patternId of [1e21, Number.MAX_VALUE]) {
      expectError(
        await request(api).post('/api/attempts').send({ ...validBody, patternId }),
        404,
        'pattern_not_found',
      );
    }
    expect(await repository.listAttempts()).toEqual([]);
  });

  it('requires solved to be a boolean and stores it as sent', async () => {
    const { api, repository } = createTestApi();

    for (const solved of [undefined, null, 1, 'true']) {
      expectError(
        await request(api).post('/api/attempts').send({ ...validBody, solved }),
        400,
        'invalid_attempt',
      );
    }

    const incorrect = await request(api)
      .post('/api/attempts')
      .send({ ...validBody, solved: false });
    expect(incorrect.status).toBe(201);
    expect(incorrect.body.attempt.solved).toBe(false);
    expect((await repository.listAttempts())[0]?.solved).toBe(false);

    const trusted = await request(api)
      .post('/api/attempts')
      .send({
        ...validBody,
        attemptId: 'attempt-trusted',
        solved: true,
        prompt: 'Z _ Z _ Z',
        answer: 'WRONG',
      });
    expect(trusted.status).toBe(201);
    expect(trusted.body.attempt).toMatchObject({
      attemptId: 'attempt-trusted',
      solved: true,
      prompt: 'Z _ Z _ Z',
    });
    expect(trusted.body.attempt).not.toHaveProperty('answer');
  });

  it('accepts solveTimeMs from 0 through 600000 and rejects other values', async () => {
    const { api } = createTestApi();

    const zero = await request(api)
      .post('/api/attempts')
      .send({ ...validBody, attemptId: 'attempt-zero', solveTimeMs: 0 });
    const max = await request(api)
      .post('/api/attempts')
      .send({ ...validBody, attemptId: 'attempt-max', solveTimeMs: 600000 });

    expect(zero.status).toBe(201);
    expect(zero.body.attempt.solveTimeMs).toBe(0);
    expect(max.status).toBe(201);
    expect(max.body.attempt.solveTimeMs).toBe(600000);

    for (const solveTimeMs of [-1, 600001, 1.5, '10', null, undefined]) {
      expectError(
        await request(api).post('/api/attempts').send({ ...validBody, solveTimeMs }),
        400,
        'invalid_attempt',
      );
    }
  });

  it('requires mode to be mask or anagram', async () => {
    const { api } = createTestApi();

    for (const mode of [undefined, null, '', 'MASK', 'other', 1]) {
      expectError(
        await request(api).post('/api/attempts').send({ ...validBody, mode }),
        400,
        'invalid_attempt',
      );
    }

    const anagram = await request(api)
      .post('/api/attempts')
      .send({ ...validBody, attemptId: 'attempt-anagram', mode: 'anagram' });
    expect(anagram.status).toBe(201);
    expect(anagram.body.attempt.mode).toBe('anagram');
  });

  it('requires a non-blank prompt of at most 60 characters and stores it verbatim', async () => {
    const { api, repository } = createTestApi();
    const longest = 'x'.repeat(60);

    const response = await request(api)
      .post('/api/attempts')
      .send({ ...validBody, prompt: longest });
    expect(response.status).toBe(201);
    expect(response.body.attempt.prompt).toBe(longest);
    expect((await repository.listAttempts())[0]?.prompt).toBe(longest);

    for (const prompt of [undefined, null, 42, '', '   ', '\t\n', 'x'.repeat(61)]) {
      expectError(
        await request(api).post('/api/attempts').send({ ...validBody, prompt }),
        400,
        'invalid_attempt',
      );
    }
  });

  it('returns 404 pattern_not_found and creates nothing when the pattern is deleted first', async () => {
    const { api, repository } = createTestApi();

    await request(api).delete('/api/patterns/1').expect(204);
    const response = await request(api).post('/api/attempts').send(validBody);

    expectError(response, 404, 'pattern_not_found');
    expect(await repository.listAttempts()).toEqual([]);
  });

  it('returns 400 invalid_request for malformed JSON or a non-object or missing body', async () => {
    const { api, repository } = createTestApi();

    const malformed = await request(api)
      .post('/api/attempts')
      .set('Content-Type', 'application/json')
      .send('{"attemptId":');
    expectError(malformed, 400, 'invalid_request');

    for (const body of ['[]', '[1]', '"SLATE"', 'null', '42', 'true', 'false']) {
      const response = await request(api)
        .post('/api/attempts')
        .set('Content-Type', 'application/json')
        .send(body);
      expectError(response, 400, 'invalid_request');
    }

    expectError(await request(api).post('/api/attempts'), 400, 'invalid_request');
    expectError(
      await request(api)
        .post('/api/attempts')
        .set('Content-Type', 'application/json')
        .send(''),
      400,
      'invalid_request',
    );
    expectError(
      await request(api)
        .post('/api/attempts')
        .set('Content-Type', 'text/plain')
        .send(JSON.stringify(validBody)),
      400,
      'invalid_request',
    );
    expect(await repository.listAttempts()).toEqual([]);
  });

  it('returns 400 invalid_attempt for an empty object body', async () => {
    const { api, repository } = createTestApi();

    expectError(await request(api).post('/api/attempts').send({}), 400, 'invalid_attempt');
    expect(await repository.listAttempts()).toEqual([]);
  });

  it('returns 413 payload_too_large for a body over 10 KB and creates nothing', async () => {
    const { api, repository } = createTestApi({
      initialAttempts: [storedAttempt()],
    });

    const response = await request(api)
      .post('/api/attempts')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ ...validBody, prompt: 'x'.repeat(11 * 1024) }));

    expectError(response, 413, 'payload_too_large');
    expect(await repository.listAttempts()).toEqual([storedAttempt()]);
  });

  it('creates exactly one row and returns 201 and 200 for concurrent identical attemptIds', async () => {
    const { api, repository } = createTestApi();

    const responses = await Promise.all([
      request(api).post('/api/attempts').send(validBody),
      request(api).post('/api/attempts').send({ ...validBody, prompt: 'E T A L S' }),
    ]);
    const attempts = await repository.listAttempts();

    expect(responses.map(({ status }) => status).sort()).toEqual([200, 201]);
    expect(attempts).toHaveLength(1);
    expect(responses[0]?.body.attempt.id).toBe(attempts[0]?.id);
    expect(responses[1]?.body.attempt.id).toBe(attempts[0]?.id);
  });

  it('returns 500 internal_error and creates nothing when the repository fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fake = createFakeRepository({ initialPatterns: [pattern({})] });
    const repository: Repository = {
      ...fake,
      async createAttempt() {
        throw new Error('database unavailable');
      },
    };
    const api = createApp({ repository, dictionaryWords });

    const response = await request(api).post('/api/attempts').send(validBody);

    expectError(response, 500, 'internal_error');
    expect(await fake.listAttempts()).toEqual([]);
  });
});

describe('attempt route immutability', () => {
  it('returns 404 not_found for PATCH, DELETE or PUT on attempt routes', async () => {
    const { api } = createTestApi();

    expectError(await request(api).patch('/api/attempts/1'), 404, 'not_found');
    expectError(await request(api).delete('/api/attempts/1'), 404, 'not_found');
    expectError(await request(api).put('/api/attempts/1'), 404, 'not_found');
    expectError(await request(api).patch('/api/attempts'), 404, 'not_found');
    expectError(await request(api).delete('/api/attempts'), 404, 'not_found');
  });
});
