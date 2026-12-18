import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { app } from './server.ts';

// Importing server.ts must work without DATABASE_URL and without opening a database
// connection; the version request below proves the app is usable as imported.
describe('GET /api/version', () => {
  it('responds with the API name and a semantic version', async () => {
    const response = await request(app).get('/api/version');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(response.body).toEqual({
      name: 'api',
      version: expect.stringMatching(/^\d+\.\d+\.\d+/),
    });
  });

  it('returns JSON 404 not_found for unknown /api routes', async () => {
    const response = await request(app).get('/api/does-not-exist');

    expect(response.status).toBe(404);
    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(response.body).toEqual({
      error: { code: 'not_found', message: expect.any(String) },
    });
  });
});
