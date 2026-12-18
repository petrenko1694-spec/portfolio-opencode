import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from './app.ts';
import { AppError, errorHandler } from './errors.ts';
import { dictionaryWords } from './test/dictionary.ts';
import { createFakeRepository } from './test/fakeRepository.ts';

function createErrorTestApp() {
  const app = express();
  app.get('/app-error', () => {
    throw new AppError(409, 'duplicate_word', 'That word is already in your deck.');
  });
  app.get('/async-error', async () => {
    await Promise.resolve();
    throw new AppError(404, 'pattern_not_found', 'That word is no longer in your deck.');
  });
  app.get('/unexpected', () => {
    throw new Error('secret database connection detail');
  });
  app.use(errorHandler);
  return app;
}

function createTestApi() {
  return createApp({ repository: createFakeRepository(), dictionaryWords });
}

describe('errorHandler', () => {
  it('maps an AppError to its status, code and message', async () => {
    const response = await request(createErrorTestApp()).get('/app-error');

    expect(response.status).toBe(409);
    expect(response.body).toEqual({
      error: { code: 'duplicate_word', message: 'That word is already in your deck.' },
    });
  });

  it('handles an AppError thrown in an async handler (Express 5 forwarding)', async () => {
    const response = await request(createErrorTestApp()).get('/async-error');

    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      error: { code: 'pattern_not_found', message: 'That word is no longer in your deck.' },
    });
  });

  it('maps an unexpected error to 500 internal_error without leaking details', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const response = await request(createErrorTestApp()).get('/unexpected');

      expect(response.status).toBe(500);
      expect(response.body).toEqual({
        error: { code: 'internal_error', message: 'Something went wrong.' },
      });
      expect(JSON.stringify(response.body)).not.toContain('secret database connection detail');
    } finally {
      consoleError.mockRestore();
    }
  });

  it('logs a redacted error message instead of the raw error object', async () => {
    const previousDatabaseUrl = process.env.DATABASE_URL;
    const previousTestDatabaseUrl = process.env.TEST_DATABASE_URL;
    const databaseUrl = 'postgresql://user:super-secret@localhost:5432/app';
    const testDatabaseUrl = 'postgresql://user:other-secret@localhost:5432/test';
    process.env.DATABASE_URL = databaseUrl;
    process.env.TEST_DATABASE_URL = testDatabaseUrl;

    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const app = express();
      app.get('/secret-error', () => {
        const error = new Error(`connection failed for ${databaseUrl} and ${testDatabaseUrl}`);
        (error as Error & { input?: string }).input = databaseUrl;
        throw error;
      });
      app.use(errorHandler);

      const response = await request(app).get('/secret-error');

      expect(response.status).toBe(500);
      expect(response.body).toEqual({
        error: { code: 'internal_error', message: 'Something went wrong.' },
      });
      expect(consoleError).toHaveBeenCalledTimes(1);
      const logged = consoleError.mock.calls.map((call) => call.map(String).join(' ')).join(' ');
      expect(logged).toContain('connection failed for [redacted] and [redacted]');
      expect(logged).not.toContain('super-secret');
      expect(logged).not.toContain('other-secret');
      expect(logged).not.toContain('postgresql://');
    } finally {
      consoleError.mockRestore();
      if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previousDatabaseUrl;
      if (previousTestDatabaseUrl === undefined) delete process.env.TEST_DATABASE_URL;
      else process.env.TEST_DATABASE_URL = previousTestDatabaseUrl;
    }
  });
});

describe('JSON body handling', () => {
  it('returns 400 invalid_request for malformed JSON', async () => {
    const response = await request(createTestApi())
      .post('/api/patterns')
      .set('Content-Type', 'application/json')
      .send('{"word":');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: { code: 'invalid_request', message: expect.any(String) },
    });
  });

  it('returns 413 payload_too_large for a body over 10 KB', async () => {
    const response = await request(createTestApi())
      .post('/api/patterns')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ word: 'SLATE', clueNote: 'x'.repeat(11 * 1024) }));

    expect(response.status).toBe(413);
    expect(response.body).toEqual({
      error: { code: 'payload_too_large', message: expect.any(String) },
    });
  });
});

describe('unknown /api routes', () => {
  it('returns the documented JSON 404 not_found envelope', async () => {
    const response = await request(createTestApi()).get('/api/does-not-exist');

    expect(response.status).toBe(404);
    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(response.body).toEqual({
      error: { code: 'not_found', message: expect.any(String) },
    });
  });

  it('returns 404 not_found for unsupported methods on a known route', async () => {
    const response = await request(createTestApi()).post('/api/version');

    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      error: { code: 'not_found', message: expect.any(String) },
    });
  });
});
