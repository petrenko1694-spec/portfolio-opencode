import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../app.ts';
import { dictionaryWords } from '../test/dictionary.ts';
import { createFakeRepository } from '../test/fakeRepository.ts';

function createTestApi(words: readonly string[] = dictionaryWords) {
  return createApp({ repository: createFakeRepository(), dictionaryWords: words });
}

function expectInvalidQuery(response: { status: number; body: unknown }) {
  expect(response.status).toBe(400);
  expect(response.body).toEqual({
    error: { code: 'invalid_query', message: expect.any(String) },
  });
}

// Distinct two-letter words in alphabetical order, for the 200-result cap.
function twoLetterWords(count: number): string[] {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  return Array.from({ length: count }, (_, index) => {
    const first = alphabet[Math.floor(index / alphabet.length)];
    const second = alphabet[index % alphabet.length];
    return `${first}${second}`;
  });
}

describe('GET /api/search', () => {
  it('matches a mask with fixed letters and wildcards, ignoring case and spaces', async () => {
    const response = await request(createTestApi()).get('/api/search').query({ mask: '_ a _ _ t' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ words: ['HABIT', 'PAINT', 'WAIST'], truncated: false });
  });

  it('matches words formed from a subset of the letter pool, in length then A–Z order', async () => {
    const response = await request(createTestApi())
      .get('/api/search')
      .query({ letters: 'a e\tp\nl t' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      words: ['AT', 'EAT', 'PEA', 'TEA', 'LATE', 'TALE', 'LEAPT', 'PETAL', 'PLATE', 'PLEAT'],
      truncated: false,
    });
  });

  it('applies both constraints when a mask and a letter pool are supplied', async () => {
    const response = await request(createTestApi())
      .get('/api/search')
      .query({ mask: '__A__', letters: 'AEPLT' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ words: ['LEAPT', 'PLATE'], truncated: false });
  });

  it('ignores a whitespace-only field when the other field is supplied', async () => {
    const response = await request(createTestApi())
      .get('/api/search')
      .query({ mask: '_A__T', letters: '  \t\n ' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ words: ['HABIT', 'PAINT', 'WAIST'], truncated: false });
  });

  it('accepts a single-character mask or letter pool and returns no matches', async () => {
    const api = createTestApi();

    await expect(request(api).get('/api/search').query({ mask: '_' })).resolves.toMatchObject({
      status: 200,
      body: { words: [], truncated: false },
    });
    await expect(request(api).get('/api/search').query({ letters: 'a' })).resolves.toMatchObject({
      status: 200,
      body: { words: [], truncated: false },
    });
  });

  it('accepts 15 letters or positions', async () => {
    const api = createTestApi();

    await expect(
      request(api).get('/api/search').query({ mask: '_'.repeat(15) }),
    ).resolves.toMatchObject({ status: 200, body: { words: [], truncated: false } });
    await expect(
      request(api).get('/api/search').query({ letters: 'A'.repeat(15) }),
    ).resolves.toMatchObject({ status: 200, body: { words: [], truncated: false } });
  });

  it('returns an empty list and no error when nothing matches', async () => {
    const response = await request(createTestApi()).get('/api/search').query({ mask: 'ZZZZZ' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ words: [], truncated: false });
  });

  it('returns 400 invalid_query when both fields are empty or whitespace-only', async () => {
    const api = createTestApi();

    expectInvalidQuery(await request(api).get('/api/search'));
    expectInvalidQuery(await request(api).get('/api/search').query({ mask: '' }));
    expectInvalidQuery(
      await request(api).get('/api/search').query({ mask: '   ', letters: '\t\n' }),
    );
  });

  it('returns 400 invalid_query for characters outside ASCII letters and the mask wildcard', async () => {
    const api = createTestApi();

    expectInvalidQuery(await request(api).get('/api/search').query({ mask: 'A1' }));
    expectInvalidQuery(await request(api).get('/api/search').query({ mask: 'É' }));
    expectInvalidQuery(await request(api).get('/api/search').query({ letters: 'A_B' }));
    expectInvalidQuery(await request(api).get('/api/search').query({ letters: 'é' }));
  });

  it('returns 400 invalid_query for more than 15 letters or positions', async () => {
    const api = createTestApi();

    expectInvalidQuery(await request(api).get('/api/search').query({ mask: '_'.repeat(16) }));
    expectInvalidQuery(await request(api).get('/api/search').query({ letters: 'A'.repeat(16) }));
  });

  it('returns 400 invalid_query for a repeated query parameter', async () => {
    expectInvalidQuery(await request(createTestApi()).get('/api/search?mask=A&mask=E'));
  });

  it('ignores unknown query parameters', async () => {
    const response = await request(createTestApi())
      .get('/api/search')
      .query({ mask: '_A__T', page: '2', sort: 'x' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ words: ['HABIT', 'PAINT', 'WAIST'], truncated: false });
  });

  it('searches only the injected dictionary', async () => {
    const response = await request(createTestApi(['AT', 'BAT', 'CAT']))
      .get('/api/search')
      .query({ letters: 'BAT' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ words: ['AT', 'BAT'], truncated: false });
  });

  it('returns the first 200 matches with truncated true when more than 200 match', async () => {
    const words = twoLetterWords(250);
    const response = await request(createTestApi(words)).get('/api/search').query({ mask: '__' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ words: words.slice(0, 200), truncated: true });
  });

  it('returns all matches with truncated false when exactly 200 match', async () => {
    const words = twoLetterWords(200);
    const response = await request(createTestApi(words)).get('/api/search').query({ mask: '__' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ words, truncated: false });
  });
});
