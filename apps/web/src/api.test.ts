import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  deletePattern,
  fetchDueQueue,
  fetchPatterns,
  fetchStats,
  saveAttempt,
  savePattern,
  searchWords,
  topUpDrill,
} from './api.ts';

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
      boxLevel: 1,
      nextReviewAt: '2026-12-18T00:00:00.000Z',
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

  it('deletes a pattern with a bodyless 204 response without parsing JSON', async () => {
    const json = vi.fn();
    const fetchMock = vi.fn().mockResolvedValue({ status: 204, ok: true, json });
    vi.stubGlobal('fetch', fetchMock);

    await expect(deletePattern(12)).resolves.toBeUndefined();

    expect(fetchMock).toHaveBeenCalledWith('/api/patterns/12', { method: 'DELETE' });
    expect(json).not.toHaveBeenCalled();
  });

  it('posts a drill top-up request and returns the added patterns', async () => {
    const added = [
      {
        id: 3,
        word: 'SLATE',
        length: 5,
        clueNote: null,
        tag: null,
        createdAt: '2026-12-20T00:00:00.000Z',
        boxLevel: 1,
        nextReviewAt: '2026-12-20T00:00:00.000Z',
      },
    ];
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ added }, 201));
    vi.stubGlobal('fetch', fetchMock);
    const controller = new AbortController();

    await expect(topUpDrill(controller.signal)).resolves.toEqual({ added });

    expect(fetchMock).toHaveBeenCalledWith('/api/drill/top-up', {
      method: 'POST',
      signal: controller.signal,
    });
  });

  it('loads the due queue with an AbortSignal', async () => {
    const dueQueue = {
      patterns: [
        {
          id: 3,
          word: 'SLATE',
          length: 5,
          clueNote: null,
          tag: null,
          createdAt: '2026-12-20T00:00:00.000Z',
          boxLevel: 1,
          nextReviewAt: '2026-12-20T00:00:00.000Z',
        },
      ],
      dueCount: 3,
    };
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(dueQueue));
    vi.stubGlobal('fetch', fetchMock);
    const controller = new AbortController();

    await expect(fetchDueQueue(controller.signal)).resolves.toEqual(dueQueue);

    expect(fetchMock).toHaveBeenCalledWith('/api/drill/due', { signal: controller.signal });
  });

  it('posts an attempt payload and accepts both 200 and 201 confirmations', async () => {
    const attempt = {
      id: 9,
      attemptId: 'attempt-1',
      patternId: 4,
      solved: true,
      solveTimeMs: 1840,
      mode: 'mask',
      prompt: '_ L A _ E',
      createdAt: '2026-12-20T00:00:00.000Z',
    };
    const input = {
      attemptId: 'attempt-1',
      patternId: 4,
      solved: true,
      solveTimeMs: 1840,
      mode: 'mask' as const,
      prompt: '_ L A _ E',
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ attempt }, 201))
      .mockResolvedValueOnce(jsonResponse({ attempt }, 200));
    vi.stubGlobal('fetch', fetchMock);

    await expect(saveAttempt(input)).resolves.toEqual({ attempt });
    await expect(saveAttempt(input)).resolves.toEqual({ attempt });

    expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/attempts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/attempts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
  });

  it('preserves API errors for attempt requests', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse({ error: { code: 'pattern_not_found', message: 'That word was not found.' } }, 404),
      ),
    );

    await expect(
      saveAttempt({
        attemptId: 'attempt-1',
        patternId: 4,
        solved: true,
        solveTimeMs: 0,
        mode: 'mask',
        prompt: 'S _ A _ E',
      }),
    ).rejects.toMatchObject({
      name: 'ApiError',
      status: 404,
      code: 'pattern_not_found',
    });
  });

  it('preserves API errors for delete requests', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ error: { code: 'pattern_not_found', message: 'Not found' } }, 404));
    vi.stubGlobal('fetch', fetchMock);

    await expect(deletePattern(12)).rejects.toMatchObject({
      name: 'ApiError',
      status: 404,
      code: 'pattern_not_found',
      message: 'Not found',
    });
    expect(fetchMock).toHaveBeenCalledWith('/api/patterns/12', { method: 'DELETE' });
  });

  it('forwards AbortSignals and returns stats', async () => {
    const stats = {
      byLength: [{ length: 2, attempts: 2, solved: 1, accuracy: 0.5, averageSolveTimeMs: 2000 }],
      byTag: [{ tag: 'alpha', attempts: 2, solved: 1, accuracy: 0.5, averageSolveTimeMs: 2000 }],
      mostMissed: [
        {
          patternId: 4,
          word: 'QXZ',
          unsolvedCount: 1,
          lastAttemptAt: '2026-12-21T10:00:03.000Z',
        },
      ],
      untaggedWords: 3,
    };
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(stats));
    vi.stubGlobal('fetch', fetchMock);
    const controller = new AbortController();

    await expect(fetchStats(controller.signal)).resolves.toEqual(stats);

    expect(fetchMock).toHaveBeenCalledWith('/api/stats', { signal: controller.signal });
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
