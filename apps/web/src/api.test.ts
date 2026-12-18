import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, fetchPatterns, savePattern, searchWords } from './api.ts';

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('API client', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends normalized search query values as relative API parameters', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ words: ['SLATE'], truncated: false }));
    vi.stubGlobal('fetch', fetchMock);

    await searchWords({ mask: '_A__T', letters: 'AEPLT' });

    expect(fetchMock).toHaveBeenCalledWith('/api/search?mask=_A__T&letters=AEPLT', {
      signal: undefined,
    });
  });

  it('forwards AbortSignals when loading saved patterns', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ patterns: [] }));
    vi.stubGlobal('fetch', fetchMock);
    const controller = new AbortController();

    await fetchPatterns(controller.signal);

    expect(fetchMock).toHaveBeenCalledWith('/api/patterns', { signal: controller.signal });
  });

  it('posts the saved pattern JSON', async () => {
    const pattern = {
      id: 8,
      word: 'SLATE',
      length: 5,
      clueNote: null,
      tag: null,
      createdAt: '2026-12-18T00:00:00.000Z',
    };
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ pattern }, 201));
    vi.stubGlobal('fetch', fetchMock);

    await savePattern({ word: 'SLATE', clueNote: null, tag: null });

    expect(fetchMock).toHaveBeenCalledWith('/api/patterns', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ word: 'SLATE', clueNote: null, tag: null }),
    });
  });

  it('throws an ApiError with the status and API error details', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ error: { code: 'duplicate_word', message: 'Already saved' } }, 409)),
    );

    await expect(savePattern({ word: 'SLATE', clueNote: null, tag: null })).rejects.toMatchObject({
      name: 'ApiError',
      status: 409,
      code: 'duplicate_word',
      message: 'Already saved',
    });
    await expect(savePattern({ word: 'SLATE', clueNote: null, tag: null })).rejects.toBeInstanceOf(ApiError);
  });
});
