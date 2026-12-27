import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App.tsx';

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function setHash(hash?: string) {
  window.history.replaceState(null, '', hash ? `/#${hash}` : '/');
}

function changeHash(hash?: string) {
  setHash(hash);
  fireEvent(window, new HashChangeEvent('hashchange'));
}

function createFetchMock() {
  return vi.fn((input: RequestInfo | URL) => {
    const url = String(input);
    if (url === '/api/drill/due') {
      return Promise.resolve(jsonResponse({ patterns: [], dueCount: 0 }));
    }
    if (url === '/api/stats') {
      return Promise.resolve(
        jsonResponse({ byLength: [], byTag: [], mostMissed: [], untaggedWords: 0 }),
      );
    }
    if (url === '/api/patterns') {
      return Promise.resolve(jsonResponse({ patterns: [] }));
    }
    return Promise.reject(new Error(`Unexpected request: ${url}`));
  });
}

function pattern(id: number, word: string) {
  const createdAt = '2026-12-25T00:00:00.000Z';
  return {
    id,
    word,
    length: word.length,
    clueNote: null,
    tag: null,
    createdAt,
    boxLevel: 1,
    nextReviewAt: createdAt,
  };
}

function attemptResponse(attemptId: string, solved: boolean, mode: 'mask' | 'anagram', prompt: string) {
  return jsonResponse(
    {
      attempt: {
        id: 1,
        attemptId,
        patternId: 1,
        solved,
        solveTimeMs: 10,
        mode,
        prompt,
        createdAt: '2026-12-25T00:00:00.000Z',
      },
    },
    201,
  );
}

describe('App navigation', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', '/');
  });

  it('uses Solver as the default and marks the active navigation link', async () => {
    vi.stubGlobal('fetch', createFetchMock());
    setHash();

    render(<App />);

    expect(screen.getByRole('heading', { level: 1, name: 'Solver' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Solver' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Deck' })).not.toHaveAttribute('aria-current');
    await screen.findByText('Enter a mask, a letter pool, or both.');
  });

  it('opens the hash view and follows later hash changes', async () => {
    vi.stubGlobal('fetch', createFetchMock());
    setHash('deck');

    render(<App />);

    expect(screen.getByRole('heading', { level: 1, name: 'Deck' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Deck' })).toHaveAttribute('aria-current', 'page');

    changeHash('practice');

    expect(await screen.findByRole('heading', { level: 1, name: 'Practice' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Practice' })).toHaveAttribute('aria-current', 'page');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Start Practice Drill' })).toBeEnabled(),
    );
  });

  it('renders the Stats view from GET /api/stats', async () => {
    const fetchMock = createFetchMock();
    vi.stubGlobal('fetch', fetchMock);
    setHash('stats');

    render(<App />);

    expect(screen.getByRole('heading', { level: 1, name: 'Stats' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Stats' })).toHaveAttribute('aria-current', 'page');
    await screen.findByText('No attempts yet. Run a Practice Drill to see stats.');
    expect(fetchMock).toHaveBeenCalledWith('/api/stats', { signal: expect.any(AbortSignal) });
  });

  it('requests stats again when returning to the Stats view', async () => {
    const fetchMock = createFetchMock();
    vi.stubGlobal('fetch', fetchMock);
    setHash('stats');

    render(<App />);
    await screen.findByText('No attempts yet. Run a Practice Drill to see stats.');
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/stats')).toHaveLength(1);

    changeHash('deck');
    expect(await screen.findByRole('heading', { level: 1, name: 'Deck' })).toBeInTheDocument();

    changeHash('stats');
    await screen.findByText('No attempts yet. Run a Practice Drill to see stats.');
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/stats')).toHaveLength(2);
  });

  it('opens Solver for an unknown hash', () => {
    vi.stubGlobal('fetch', createFetchMock());
    setHash('not-a-view');

    render(<App />);

    expect(screen.getByRole('heading', { level: 1, name: 'Solver' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Solver' })).toHaveAttribute('aria-current', 'page');
  });
});

describe('Header Due Today badge', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', '/');
  });

  it('is hidden until the first due response and shows zero', async () => {
    let resolveDue!: (response: Response) => void;
    const duePromise = new Promise<Response>((resolve) => {
      resolveDue = resolve;
    });
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url === '/api/drill/due') return duePromise;
        if (url === '/api/patterns') return Promise.resolve(jsonResponse({ patterns: [] }));
        throw new Error(`Unexpected request: ${url}`);
      }),
    );
    setHash();

    render(<App />);

    expect(screen.queryByText(/Due Today:/)).not.toBeInTheDocument();
    resolveDue(jsonResponse({ patterns: [], dueCount: 0 }));
    expect(await screen.findByText('Due Today: 0')).toBeInTheDocument();
  });

  it('refreshes on every hash change even when the view is unchanged', async () => {
    let dueCalls = 0;
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/drill/due') {
        dueCalls += 1;
        return Promise.resolve(
          jsonResponse({ patterns: [], dueCount: dueCalls === 1 ? 3 : dueCalls === 2 ? 2 : 4 }),
        );
      }
      if (url === '/api/patterns') return Promise.resolve(jsonResponse({ patterns: [] }));
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    setHash('deck');

    render(<App />);
    expect(await screen.findByText('Due Today: 3')).toBeInTheDocument();

    changeHash('solver');
    expect(await screen.findByText('Due Today: 2')).toBeInTheDocument();

    changeHash('solver');
    expect(await screen.findByText('Due Today: 4')).toBeInTheDocument();
    expect(dueCalls).toBe(3);
  });

  it('hides silently on failure and retries on the next view change', async () => {
    let dueCalls = 0;
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/drill/due') {
        dueCalls += 1;
        if (dueCalls === 1) return Promise.resolve(jsonResponse({ patterns: [], dueCount: 2 }));
        if (dueCalls === 2) return Promise.reject(new Error('offline'));
        return Promise.resolve(jsonResponse({ patterns: [], dueCount: 4 }));
      }
      if (url === '/api/patterns') return Promise.resolve(jsonResponse({ patterns: [] }));
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    setHash('deck');

    render(<App />);
    expect(await screen.findByText('Due Today: 2')).toBeInTheDocument();

    changeHash('solver');
    expect(await screen.findByRole('heading', { level: 1, name: 'Solver' })).toBeInTheDocument();
    await waitFor(() => expect(dueCalls).toBe(2));
    expect(screen.queryByText(/Due Today:/)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    changeHash('deck');
    expect(await screen.findByText('Due Today: 4')).toBeInTheDocument();
    expect(dueCalls).toBe(3);
  });

  it('hides while refreshing and ignores late responses from older requests', async () => {
    const resolvers: Array<(response: Response) => void> = [];
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/drill/due') {
        return new Promise<Response>((resolve) => {
          resolvers.push(resolve);
        });
      }
      if (url === '/api/patterns') return Promise.resolve(jsonResponse({ patterns: [] }));
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    setHash();

    render(<App />);
    await waitFor(() => expect(resolvers).toHaveLength(1));
    resolvers[0]!(jsonResponse({ patterns: [], dueCount: 5 }));
    expect(await screen.findByText('Due Today: 5')).toBeInTheDocument();

    changeHash('deck');
    await waitFor(() => expect(resolvers).toHaveLength(2));
    expect(screen.queryByText(/Due Today:/)).not.toBeInTheDocument();

    changeHash('solver');
    await waitFor(() => expect(resolvers).toHaveLength(3));
    resolvers[2]!(jsonResponse({ patterns: [], dueCount: 1 }));
    expect(await screen.findByText('Due Today: 1')).toBeInTheDocument();

    resolvers[1]!(jsonResponse({ patterns: [], dueCount: 9 }));
    await waitFor(() => expect(screen.queryByText('Due Today: 9')).not.toBeInTheDocument());
    expect(screen.getByText('Due Today: 1')).toBeInTheDocument();
  });

  it('shows the badge again after a hidden refresh fails and a later refresh succeeds', async () => {
    let dueCalls = 0;
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/drill/due') {
        dueCalls += 1;
        if (dueCalls === 2) return Promise.resolve(jsonResponse({ error: { code: 'internal_error', message: 'Failed' } }, 500));
        return Promise.resolve(jsonResponse({ patterns: [], dueCount: dueCalls }));
      }
      if (url === '/api/patterns') return Promise.resolve(jsonResponse({ patterns: [] }));
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    setHash();

    render(<App />);
    expect(await screen.findByText('Due Today: 1')).toBeInTheDocument();

    changeHash('deck');
    await waitFor(() => expect(dueCalls).toBe(2));
    expect(screen.queryByText(/Due Today:/)).not.toBeInTheDocument();

    changeHash('solver');
    expect(await screen.findByText('Due Today: 3')).toBeInTheDocument();
  });

  it('aborts an in-flight due request on unmount', async () => {
    let signal: AbortSignal | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input) === '/api/drill/due') {
          signal = init?.signal ?? undefined;
          return new Promise<Response>(() => {});
        }
        return Promise.resolve(jsonResponse({ patterns: [] }));
      }),
    );
    setHash();

    const { unmount } = render(<App />);
    await waitFor(() => expect(signal).toBeDefined());
    unmount();

    expect(signal?.aborted).toBe(true);
  });

  it('refreshes after a confirmed attempt in Practice', async () => {
    let dueCalls = 0;
    let attemptCalls = 0;
    const dueQueues = [
      { patterns: [], dueCount: 0 },
      { patterns: [], dueCount: 0 },
      { patterns: [], dueCount: 1 },
    ];
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/drill/due') {
        dueCalls += 1;
        return Promise.resolve(jsonResponse(dueQueues[dueCalls - 1] ?? { patterns: [], dueCount: 1 }));
      }
      if (url === '/api/patterns') {
        return Promise.resolve(
          jsonResponse({
            patterns: [
              pattern(1, 'AB'),
              pattern(2, 'CDEF'),
              pattern(3, 'GHIJK'),
              pattern(4, 'LMNOP'),
              pattern(5, 'QRSTU'),
            ],
          }),
        );
      }
      if (url === '/api/attempts' && init?.method === 'POST') {
        attemptCalls += 1;
        const body = JSON.parse(String(init.body));
        return Promise.resolve(attemptResponse(body.attemptId, body.solved, body.mode, body.prompt));
      }
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('crypto', { randomUUID: () => 'attempt-1' } as unknown as Crypto);
    setHash('practice');

    render(<App />);
    expect(await screen.findByText('Due Today: 0')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Start Practice Drill' })).toBeEnabled(),
    );
    expect(screen.getByRole('radio', { name: 'Free Practice' })).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));
    await screen.findByRole('heading', { name: 'Question 1 of 5' });
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'ZZ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit answer' }));

    expect(await screen.findByText('Due Today: 1')).toBeInTheDocument();
    expect(dueCalls).toBe(3);
    expect(attemptCalls).toBe(1);
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
  });
});
