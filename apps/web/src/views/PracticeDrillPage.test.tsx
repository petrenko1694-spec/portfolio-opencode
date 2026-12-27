import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { AttemptInput, WordPattern } from '../api.ts';
import PracticeDrillPage from './PracticeDrillPage.tsx';

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function pattern(id: number, word: string): WordPattern {
  const createdAt = '2026-12-20T00:00:00.000Z';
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

const deck = [
  pattern(1, 'SLATE'),
  pattern(2, 'CRANE'),
  pattern(3, 'ADOBE'),
  pattern(4, 'PLANT'),
  pattern(5, 'STONE'),
  pattern(6, 'TRAIN'),
];

function dueResponse(patterns: WordPattern[], dueCount = patterns.length) {
  return jsonResponse({ patterns, dueCount });
}

function emptyDueResponse() {
  return jsonResponse({ patterns: [], dueCount: 0 });
}

function requests(fetchMock: ReturnType<typeof vi.fn>): string[] {
  return fetchMock.mock.calls.map(([input, init]) => {
    const method = (init as RequestInit | undefined)?.method ?? 'GET';
    return `${method} ${String(input)}`;
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function attemptFor(init?: RequestInit, status = 201) {
  const payload = JSON.parse(String(init?.body)) as AttemptInput;
  return jsonResponse(
    {
      attempt: {
        id: 1,
        attemptId: payload.attemptId,
        patternId: payload.patternId,
        solved: payload.solved,
        solveTimeMs: payload.solveTimeMs,
        mode: payload.mode,
        prompt: payload.prompt,
        createdAt: '2026-12-20T00:00:00.000Z',
      },
    },
    status,
  );
}

function attemptPayloads(fetchMock: ReturnType<typeof vi.fn>): AttemptInput[] {
  return fetchMock.mock.calls
    .filter(([input]) => input === '/api/attempts')
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)) as AttemptInput);
}

function stubAttemptIds(prefix = 'attempt-uuid-') {
  let count = 0;
  vi.stubGlobal(
    'crypto',
    {
      randomUUID: () => {
        count += 1;
        return `${prefix}${count}`;
      },
    } as unknown as Crypto,
  );
}

async function waitForStartEnabled() {
  const startButton = screen.getByRole('button', { name: 'Start Practice Drill' });
  await waitFor(() => expect(startButton).toBeEnabled());
  return startButton;
}

async function completeDrillWithWrongAnswers() {
  for (let index = 0; index < 5; index += 1) {
    await screen.findByRole('heading', { name: `Question ${index + 1} of 5` });
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'ZZ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit answer' }));
    if (index < 4) {
      fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
    }
  }
  await screen.findByText('You got 0 of 5 correct.');
}

async function completeDueDrillWithWords(words: string[]) {
  for (let index = 0; index < words.length; index += 1) {
    await screen.findByRole('heading', { name: `Question ${index + 1} of 5` });
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: words[index] } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit answer' }));
    if (index < words.length - 1) {
      fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
    }
  }
  await screen.findByText('You got 5 of 5 correct.');
}

async function startShortDeckDrill(initialDeck: WordPattern[]) {
  let deckCalls = 0;
  const fetchMock = vi.fn().mockImplementation((input: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (input === '/api/drill/due' && method === 'GET') {
      return Promise.resolve(emptyDueResponse());
    }
    if (input === '/api/patterns' && method === 'GET') {
      deckCalls += 1;
      return Promise.resolve(jsonResponse({ patterns: deckCalls === 1 ? initialDeck : deck }));
    }
    if (input === '/api/drill/top-up' && method === 'POST') {
      return Promise.resolve(jsonResponse({ added: deck.slice(initialDeck.length) }, 201));
    }
    throw new Error(`Unexpected request: ${method} ${input}`);
  });
  vi.stubGlobal('fetch', fetchMock);

  render(<PracticeDrillPage rng={() => 0} />);
  await waitForStartEnabled();
  fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));
  await screen.findByRole('heading', { name: 'Question 1 of 5' });

  return fetchMock;
}

describe('PracticeDrillPage modes', () => {
  it('shows a loading state with disabled mode controls until the due queue resolves', async () => {
    const dueRequest = deferred<Response>();
    const fetchMock = vi.fn().mockImplementation((input: string) => {
      if (input === '/api/drill/due') return dueRequest.promise;
      throw new Error(`Unexpected request: ${input}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<PracticeDrillPage rng={() => 0} />);

    expect(screen.getByRole('group', { name: 'Practice mode' })).toBeInTheDocument();
    expect(screen.getByText('Loading due queue…')).toBeInTheDocument();
    const dueRadio = screen.getByRole('radio', { name: 'Due Queue' });
    const freeRadio = screen.getByRole('radio', { name: 'Free Practice' });
    expect(dueRadio).toBeDisabled();
    expect(freeRadio).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Start Practice Drill' })).toBeDisabled();
    expect(requests(fetchMock)).toEqual(['GET /api/drill/due']);

    dueRequest.resolve(dueResponse([pattern(7, 'SLATE'), pattern(8, 'CRANE')], 2));

    await waitFor(() => expect(dueRadio).toBeEnabled());
    expect(dueRadio).toBeChecked();
    expect(freeRadio).not.toBeChecked();
    expect(freeRadio).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Start Practice Drill' })).toBeEnabled();
  });

  it('selects Free Practice and disables Due Queue when no words are due', async () => {
    const fetchMock = vi.fn().mockImplementation((input: string) => {
      if (input === '/api/drill/due') return Promise.resolve(emptyDueResponse());
      throw new Error(`Unexpected request: ${input}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<PracticeDrillPage rng={() => 0} />);
    await waitForStartEnabled();

    expect(screen.getByRole('radio', { name: 'Free Practice' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Due Queue' })).toBeDisabled();
    expect(screen.getByRole('radio', { name: 'Due Queue' })).not.toBeChecked();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('switches modes without sending a preparation request', async () => {
    const fetchMock = vi.fn().mockImplementation((input: string) => {
      if (input === '/api/drill/due') return Promise.resolve(dueResponse([pattern(7, 'SLATE')], 1));
      throw new Error(`Unexpected request: ${input}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<PracticeDrillPage rng={() => 0} />);
    await waitForStartEnabled();
    const dueRadio = screen.getByRole('radio', { name: 'Due Queue' });
    const freeRadio = screen.getByRole('radio', { name: 'Free Practice' });
    expect(dueRadio).toBeChecked();

    fireEvent.click(freeRadio);

    expect(freeRadio).toBeChecked();
    expect(dueRadio).not.toBeChecked();
    expect(requests(fetchMock)).toEqual(['GET /api/drill/due']);

    fireEvent.click(dueRadio);

    expect(dueRadio).toBeChecked();
    expect(freeRadio).not.toBeChecked();
    expect(requests(fetchMock)).toEqual(['GET /api/drill/due']);
    expect(screen.getByRole('button', { name: 'Start Practice Drill' })).toBeEnabled();
  });

  it('shows an alert and retries the due load when the initial request fails', async () => {
    let dueCalls = 0;
    const retryRequest = deferred<Response>();
    const fetchMock = vi.fn().mockImplementation((input: string) => {
      if (input === '/api/drill/due') {
        dueCalls += 1;
        if (dueCalls === 1) {
          return Promise.resolve(
            jsonResponse({ error: { code: 'internal_error', message: 'Failed' } }, 500),
          );
        }
        return retryRequest.promise;
      }
      throw new Error(`Unexpected request: ${input}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<PracticeDrillPage rng={() => 0} />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not load the due queue.');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: 'Due Queue' })).not.toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: 'Free Practice' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start Practice Drill' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Question/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(screen.getByText('Loading due queue…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start Practice Drill' })).toBeDisabled();
    expect(screen.getByRole('radio', { name: 'Due Queue' })).toBeDisabled();
    expect(requests(fetchMock)).toEqual(['GET /api/drill/due', 'GET /api/drill/due']);

    retryRequest.resolve(dueResponse([pattern(7, 'SLATE')], 1));

    await waitFor(() =>
      expect(screen.getByRole('radio', { name: 'Due Queue' })).toBeChecked(),
    );
    expect(screen.getByRole('button', { name: 'Start Practice Drill' })).toBeEnabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('aborts the initial due request on unmount and ignores its late response', async () => {
    const dueRequest = deferred<Response>();
    let signal: AbortSignal | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
        signal = init?.signal ?? undefined;
        return dueRequest.promise;
      }),
    );

    const { unmount } = render(<PracticeDrillPage rng={() => 0} />);
    await waitFor(() => expect(signal).toBeDefined());

    unmount();

    expect(signal?.aborted).toBe(true);
    dueRequest.resolve(dueResponse([pattern(7, 'SLATE')], 1));
    await Promise.resolve();
    expect(screen.queryByRole('radio', { name: 'Due Queue' })).not.toBeInTheDocument();
  });
});

describe('PracticeDrillPage Free Practice preparation', () => {
  it('starts a drill with a sufficient deck without calling top-up or another due request', async () => {
    const deckRequest = deferred<Response>();
    const fetchMock = vi.fn().mockImplementation((input: string) => {
      if (input === '/api/drill/due') return Promise.resolve(emptyDueResponse());
      if (input === '/api/patterns') return deckRequest.promise;
      throw new Error(`Unexpected request: ${input}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<PracticeDrillPage rng={() => 0} />);
    await waitForStartEnabled();
    const startButton = screen.getByRole('button', { name: 'Start Practice Drill' });
    fireEvent.click(startButton);

    expect(screen.getByText('Preparing your drill…')).toBeInTheDocument();
    expect(startButton).toBeDisabled();
    expect(screen.getByRole('radio', { name: 'Due Queue' })).toBeDisabled();
    expect(screen.getByRole('radio', { name: 'Free Practice' })).toBeDisabled();
    expect(requests(fetchMock)).toEqual(['GET /api/drill/due', 'GET /api/patterns']);

    deckRequest.resolve(jsonResponse({ patterns: deck }));

    expect(await screen.findByRole('heading', { name: 'Question 1 of 5' })).toBeInTheDocument();
    expect(screen.getByText('_ _ A T E')).toBeInTheDocument();
    expect(screen.getByLabelText('Your answer')).toHaveFocus();
    expect(requests(fetchMock)).toEqual(['GET /api/drill/due', 'GET /api/patterns']);
  });

  it('uses the Free Practice chain when switched while due words exist', async () => {
    const due = [pattern(10, 'GRAPH'), pattern(11, 'PLUMB'), pattern(12, 'CRISP')];
    const fetchMock = vi.fn().mockImplementation((input: string) => {
      if (input === '/api/drill/due') return Promise.resolve(dueResponse(due, due.length));
      if (input === '/api/patterns') return Promise.resolve(jsonResponse({ patterns: deck }));
      throw new Error(`Unexpected request: ${input}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<PracticeDrillPage rng={() => 0} />);
    await waitForStartEnabled();
    expect(screen.getByRole('radio', { name: 'Due Queue' })).toBeChecked();

    fireEvent.click(screen.getByRole('radio', { name: 'Free Practice' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));

    expect(await screen.findByRole('heading', { name: 'Question 1 of 5' })).toBeInTheDocument();
    expect(requests(fetchMock)).toEqual(['GET /api/drill/due', 'GET /api/patterns']);
  });

  it('tops up an empty deck, reloads it and starts the drill', async () => {
    const fetchMock = await startShortDeckDrill([]);

    expect(requests(fetchMock)).toEqual([
      'GET /api/drill/due',
      'GET /api/patterns',
      'POST /api/drill/top-up',
      'GET /api/patterns',
    ]);
  });

  it('tops up a short deck, reloads it and starts the drill', async () => {
    const fetchMock = await startShortDeckDrill(deck.slice(0, 2));

    expect(requests(fetchMock)).toEqual([
      'GET /api/drill/due',
      'GET /api/patterns',
      'POST /api/drill/top-up',
      'GET /api/patterns',
    ]);
  });

  it('shows an alert and retries the whole chain after an initial deck load failure', async () => {
    let deckCalls = 0;
    const fetchMock = vi.fn().mockImplementation((input: string) => {
      if (input === '/api/drill/due') return Promise.resolve(emptyDueResponse());
      if (input === '/api/patterns') {
        deckCalls += 1;
        return Promise.resolve(
          deckCalls === 1
            ? jsonResponse({ error: { code: 'internal_error', message: 'Failed' } }, 500)
            : jsonResponse({ patterns: deck }),
        );
      }
      throw new Error(`Unexpected request: ${input}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<PracticeDrillPage rng={() => 0} />);
    await waitForStartEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not load the deck.');
    expect(screen.queryByRole('heading', { name: /Question/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start Practice Drill' })).toBeEnabled();
    expect(screen.getByRole('radio', { name: 'Free Practice' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByRole('heading', { name: 'Question 1 of 5' })).toBeInTheDocument();
    expect(requests(fetchMock)).toEqual([
      'GET /api/drill/due',
      'GET /api/patterns',
      'GET /api/patterns',
    ]);
  });

  it('shows an alert and retries from the first deck load after a top-up failure', async () => {
    let deckCalls = 0;
    let topUpCalls = 0;
    const fetchMock = vi.fn().mockImplementation((input: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (input === '/api/drill/due' && method === 'GET') {
        return Promise.resolve(emptyDueResponse());
      }
      if (input === '/api/patterns' && method === 'GET') {
        deckCalls += 1;
        return Promise.resolve(
          jsonResponse({ patterns: deckCalls >= 3 ? deck : deck.slice(0, 2) }),
        );
      }
      if (input === '/api/drill/top-up' && method === 'POST') {
        topUpCalls += 1;
        return Promise.resolve(
          topUpCalls === 1
            ? jsonResponse({ error: { code: 'internal_error', message: 'Failed' } }, 500)
            : jsonResponse({ added: deck.slice(2) }, 201),
        );
      }
      throw new Error(`Unexpected request: ${method} ${input}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<PracticeDrillPage rng={() => 0} />);
    await waitForStartEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not add Starter Pack words.');
    expect(screen.queryByRole('heading', { name: /Question/ })).not.toBeInTheDocument();
    expect(requests(fetchMock)).toEqual([
      'GET /api/drill/due',
      'GET /api/patterns',
      'POST /api/drill/top-up',
    ]);

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByRole('heading', { name: 'Question 1 of 5' })).toBeInTheDocument();
    expect(requests(fetchMock)).toEqual([
      'GET /api/drill/due',
      'GET /api/patterns',
      'POST /api/drill/top-up',
      'GET /api/patterns',
      'POST /api/drill/top-up',
      'GET /api/patterns',
    ]);
  });

  it('shows a deck load alert and retries the whole chain after a post-top-up failure', async () => {
    let deckCalls = 0;
    const fetchMock = vi.fn().mockImplementation((input: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (input === '/api/drill/due' && method === 'GET') {
        return Promise.resolve(emptyDueResponse());
      }
      if (input === '/api/patterns' && method === 'GET') {
        deckCalls += 1;
        if (deckCalls === 2) {
          return Promise.resolve(
            jsonResponse({ error: { code: 'internal_error', message: 'Failed' } }, 500),
          );
        }
        return Promise.resolve(
          jsonResponse({ patterns: deckCalls >= 4 ? deck : deck.slice(0, 2) }),
        );
      }
      if (input === '/api/drill/top-up' && method === 'POST') {
        return Promise.resolve(jsonResponse({ added: deck.slice(2) }, 201));
      }
      throw new Error(`Unexpected request: ${method} ${input}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<PracticeDrillPage rng={() => 0} />);
    await waitForStartEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not load the deck.');
    expect(screen.queryByRole('heading', { name: /Question/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByRole('heading', { name: 'Question 1 of 5' })).toBeInTheDocument();
    expect(requests(fetchMock)).toEqual([
      'GET /api/drill/due',
      'GET /api/patterns',
      'POST /api/drill/top-up',
      'GET /api/patterns',
      'GET /api/patterns',
      'POST /api/drill/top-up',
      'GET /api/patterns',
    ]);
  });

  it('stays on the start screen when the reloaded deck is still too short', async () => {
    let deckCalls = 0;
    const fetchMock = vi.fn().mockImplementation((input: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (input === '/api/drill/due' && method === 'GET') {
        return Promise.resolve(emptyDueResponse());
      }
      if (input === '/api/patterns' && method === 'GET') {
        deckCalls += 1;
        return Promise.resolve(
          jsonResponse({ patterns: deckCalls === 1 ? deck.slice(0, 2) : deck.slice(0, 4) }),
        );
      }
      if (input === '/api/drill/top-up' && method === 'POST') {
        return Promise.resolve(jsonResponse({ added: [] }, 201));
      }
      throw new Error(`Unexpected request: ${method} ${input}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<PracticeDrillPage rng={() => 0} />);
    await waitForStartEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Not enough words to start a drill.');
    expect(screen.queryByRole('heading', { name: /Question/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start Practice Drill' })).toBeEnabled();
    expect(screen.getByRole('radio', { name: 'Free Practice' })).toBeChecked();
  });

  it('sends only one preparation request when Start is activated twice', async () => {
    const fetchMock = vi.fn().mockImplementation((input: string) => {
      if (input === '/api/drill/due') return Promise.resolve(emptyDueResponse());
      if (input === '/api/patterns') return new Promise<Response>(() => {});
      throw new Error(`Unexpected request: ${input}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<PracticeDrillPage rng={() => 0} />);
    const startButton = await waitForStartEnabled();
    fireEvent.click(startButton);
    fireEvent.click(startButton);

    expect(fetchMock.mock.calls.filter(([input]) => input === '/api/patterns')).toHaveLength(1);
    expect(requests(fetchMock)).toEqual(['GET /api/drill/due', 'GET /api/patterns']);
  });

  it('aborts preparation on unmount and ignores the late response', async () => {
    const deckRequest = deferred<Response>();
    let signal: AbortSignal | undefined;
    const fetchMock = vi.fn().mockImplementation((input: string, init?: RequestInit) => {
      if (input === '/api/drill/due') return Promise.resolve(emptyDueResponse());
      if (input === '/api/patterns') {
        signal = init?.signal ?? undefined;
        return deckRequest.promise;
      }
      throw new Error(`Unexpected request: ${input}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const { unmount } = render(<PracticeDrillPage rng={() => 0} />);
    await waitForStartEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));
    await waitFor(() => expect(signal).toBeDefined());

    unmount();

    expect(signal?.aborted).toBe(true);
    deckRequest.resolve(jsonResponse({ patterns: deck }));
    await Promise.resolve();
    expect(screen.queryByRole('heading', { name: 'Question 1 of 5' })).not.toBeInTheDocument();
  });
});

describe('PracticeDrillPage Due Queue preparation', () => {
  const dueWords = [
    pattern(10, 'SLATE'),
    pattern(11, 'CRANE'),
    pattern(12, 'ADOBE'),
    pattern(13, 'PLANT'),
    pattern(14, 'STONE'),
    pattern(15, 'TRAIN'),
  ];

  it('uses the first five due words in order without deck or top-up requests', async () => {
    let dueCalls = 0;
    const preparationRequest = deferred<Response>();
    const fetchMock = vi.fn().mockImplementation((input: string, init?: RequestInit) => {
      if (input === '/api/drill/due') {
        dueCalls += 1;
        if (dueCalls === 2) return preparationRequest.promise;
        return Promise.resolve(dueResponse(dueWords, dueWords.length));
      }
      if (input === '/api/attempts') return Promise.resolve(attemptFor(init));
      throw new Error(`Unexpected request: ${input}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    stubAttemptIds();

    render(<PracticeDrillPage rng={() => 0} now={() => 100} />);
    const startButton = await waitForStartEnabled();
    expect(screen.getByRole('radio', { name: 'Due Queue' })).toBeChecked();

    fireEvent.click(startButton);

    expect(screen.getByText('Preparing your drill…')).toBeInTheDocument();
    expect(startButton).toBeDisabled();
    expect(screen.getByRole('radio', { name: 'Due Queue' })).toBeDisabled();
    expect(screen.getByRole('radio', { name: 'Free Practice' })).toBeDisabled();
    expect(requests(fetchMock)).toEqual(['GET /api/drill/due', 'GET /api/drill/due']);

    preparationRequest.resolve(dueResponse(dueWords, dueWords.length));

    expect(await screen.findByRole('heading', { name: 'Question 1 of 5' })).toBeInTheDocument();
    expect(screen.getByText('_ _ A T E')).toBeInTheDocument();

    await completeDrillWithWrongAnswers();

    expect(attemptPayloads(fetchMock).map(({ patternId }) => patternId)).toEqual([
      10, 11, 12, 13, 14,
    ]);
    expect(requests(fetchMock).filter((request) => request.includes('/api/patterns'))).toEqual([]);
    expect(requests(fetchMock).filter((request) => request.includes('/api/drill/top-up'))).toEqual(
      [],
    );
    expect(dueCalls).toBe(2);
  });

  it('fills remaining slots with random saved words without top-up when the deck has five words', async () => {
    const due = [deck[3]!, deck[1]!];
    const fetchMock = vi.fn().mockImplementation((input: string, init?: RequestInit) => {
      if (input === '/api/drill/due') return Promise.resolve(dueResponse(due, due.length));
      if (input === '/api/patterns') return Promise.resolve(jsonResponse({ patterns: deck }));
      if (input === '/api/attempts') return Promise.resolve(attemptFor(init));
      throw new Error(`Unexpected request: ${input}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    stubAttemptIds();

    render(<PracticeDrillPage rng={() => 0} now={() => 100} />);
    await waitForStartEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));

    await screen.findByRole('heading', { name: 'Question 1 of 5' });
    expect(requests(fetchMock)).toEqual([
      'GET /api/drill/due',
      'GET /api/drill/due',
      'GET /api/patterns',
    ]);

    await completeDrillWithWrongAnswers();

    expect(attemptPayloads(fetchMock).map(({ patternId }) => patternId)).toEqual([4, 2, 1, 3, 5]);
    expect(
      requests(fetchMock).filter((request) => request.includes('/api/drill/top-up')),
    ).toEqual([]);
  });

  it('tops up a short deck during due preparation, reloads it and fills remaining slots', async () => {
    let deckCalls = 0;
    const shortDeck = deck.slice(0, 2);
    const fetchMock = vi.fn().mockImplementation((input: string, init?: RequestInit) => {
      if (input === '/api/drill/due') return Promise.resolve(dueResponse(shortDeck, shortDeck.length));
      if (input === '/api/patterns') {
        deckCalls += 1;
        return Promise.resolve(jsonResponse({ patterns: deckCalls === 1 ? shortDeck : deck }));
      }
      if (input === '/api/drill/top-up') {
        return Promise.resolve(jsonResponse({ added: deck.slice(2) }, 201));
      }
      if (input === '/api/attempts') return Promise.resolve(attemptFor(init));
      throw new Error(`Unexpected request: ${input}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    stubAttemptIds();

    render(<PracticeDrillPage rng={() => 0} now={() => 100} />);
    await waitForStartEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));

    await screen.findByRole('heading', { name: 'Question 1 of 5' });
    expect(requests(fetchMock)).toEqual([
      'GET /api/drill/due',
      'GET /api/drill/due',
      'GET /api/patterns',
      'POST /api/drill/top-up',
      'GET /api/patterns',
    ]);

    await completeDrillWithWrongAnswers();

    expect(attemptPayloads(fetchMock).map(({ patternId }) => patternId)).toEqual([1, 2, 3, 4, 5]);
  });

  it('does not start when fewer than five distinct words can be assembled', async () => {
    const shortDeck = deck.slice(0, 2);
    const fetchMock = vi.fn().mockImplementation((input: string) => {
      if (input === '/api/drill/due') return Promise.resolve(dueResponse(shortDeck, shortDeck.length));
      if (input === '/api/patterns') return Promise.resolve(jsonResponse({ patterns: shortDeck }));
      if (input === '/api/drill/top-up') return Promise.resolve(jsonResponse({ added: [] }, 201));
      throw new Error(`Unexpected request: ${input}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<PracticeDrillPage rng={() => 0} />);
    await waitForStartEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Not enough words to start a drill.');
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Question/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start Practice Drill' })).toBeEnabled();
    expect(screen.getByRole('radio', { name: 'Due Queue' })).toBeEnabled();
    expect(requests(fetchMock)).toEqual([
      'GET /api/drill/due',
      'GET /api/drill/due',
      'GET /api/patterns',
      'POST /api/drill/top-up',
      'GET /api/patterns',
    ]);
  });

  it('returns to Free Practice with Due Queue disabled when fresh preparation finds zero due words', async () => {
    let dueCalls = 0;
    const fetchMock = vi.fn().mockImplementation((input: string) => {
      if (input === '/api/drill/due') {
        dueCalls += 1;
        return Promise.resolve(
          dueCalls === 1 ? dueResponse(dueWords, dueWords.length) : emptyDueResponse(),
        );
      }
      throw new Error(`Unexpected request: ${input}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<PracticeDrillPage rng={() => 0} />);
    await waitForStartEnabled();
    expect(screen.getByRole('radio', { name: 'Due Queue' })).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));

    await waitFor(() =>
      expect(screen.getByRole('radio', { name: 'Free Practice' })).toBeChecked(),
    );
    expect(screen.getByRole('radio', { name: 'Due Queue' })).toBeDisabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Question/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start Practice Drill' })).toBeEnabled();
    expect(requests(fetchMock)).toEqual(['GET /api/drill/due', 'GET /api/drill/due']);
  });

  it('shows a due alert and Retry restarts preparation from GET /api/drill/due', async () => {
    let dueCalls = 0;
    const fetchMock = vi.fn().mockImplementation((input: string) => {
      if (input === '/api/drill/due') {
        dueCalls += 1;
        if (dueCalls === 2) {
          return Promise.resolve(
            jsonResponse({ error: { code: 'internal_error', message: 'Failed' } }, 500),
          );
        }
        return Promise.resolve(dueResponse(dueWords, dueWords.length));
      }
      throw new Error(`Unexpected request: ${input}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<PracticeDrillPage rng={() => 0} />);
    await waitForStartEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not load the due queue.');
    expect(screen.queryByRole('heading', { name: /Question/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start Practice Drill' })).toBeEnabled();
    expect(screen.getByRole('radio', { name: 'Due Queue' })).toBeEnabled();
    expect(requests(fetchMock)).toEqual(['GET /api/drill/due', 'GET /api/drill/due']);

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByRole('heading', { name: 'Question 1 of 5' })).toBeInTheDocument();
    expect(dueCalls).toBe(3);
    expect(requests(fetchMock)).toEqual([
      'GET /api/drill/due',
      'GET /api/drill/due',
      'GET /api/drill/due',
    ]);
  });

  it('shows a deck alert and Retry restarts due preparation from GET /api/drill/due', async () => {
    const due = [deck[3]!, deck[1]!];
    let deckCalls = 0;
    const fetchMock = vi.fn().mockImplementation((input: string) => {
      if (input === '/api/drill/due') return Promise.resolve(dueResponse(due, due.length));
      if (input === '/api/patterns') {
        deckCalls += 1;
        return Promise.resolve(
          deckCalls === 1
            ? jsonResponse({ error: { code: 'internal_error', message: 'Failed' } }, 500)
            : jsonResponse({ patterns: deck }),
        );
      }
      throw new Error(`Unexpected request: ${input}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<PracticeDrillPage rng={() => 0} />);
    await waitForStartEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not load the deck.');
    expect(screen.queryByRole('heading', { name: /Question/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByRole('heading', { name: 'Question 1 of 5' })).toBeInTheDocument();
    expect(requests(fetchMock)).toEqual([
      'GET /api/drill/due',
      'GET /api/drill/due',
      'GET /api/patterns',
      'GET /api/drill/due',
      'GET /api/patterns',
    ]);
  });

  it('shows a top-up alert and Retry restarts due preparation from GET /api/drill/due', async () => {
    const shortDeck = deck.slice(0, 2);
    let deckCalls = 0;
    let topUpCalls = 0;
    const fetchMock = vi.fn().mockImplementation((input: string) => {
      if (input === '/api/drill/due') {
        return Promise.resolve(dueResponse(shortDeck, shortDeck.length));
      }
      if (input === '/api/patterns') {
        deckCalls += 1;
        return Promise.resolve(
          jsonResponse({ patterns: deckCalls >= 3 ? deck : shortDeck }),
        );
      }
      if (input === '/api/drill/top-up') {
        topUpCalls += 1;
        return Promise.resolve(
          topUpCalls === 1
            ? jsonResponse({ error: { code: 'internal_error', message: 'Failed' } }, 500)
            : jsonResponse({ added: deck.slice(2) }, 201),
        );
      }
      throw new Error(`Unexpected request: ${input}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<PracticeDrillPage rng={() => 0} />);
    await waitForStartEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not add Starter Pack words.');
    expect(screen.queryByRole('heading', { name: /Question/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByRole('heading', { name: 'Question 1 of 5' })).toBeInTheDocument();
    expect(requests(fetchMock)).toEqual([
      'GET /api/drill/due',
      'GET /api/drill/due',
      'GET /api/patterns',
      'POST /api/drill/top-up',
      'GET /api/drill/due',
      'GET /api/patterns',
      'POST /api/drill/top-up',
      'GET /api/patterns',
    ]);
  });

  it('clears a preparation alert when switching modes and starts the newly selected mode', async () => {
    let dueCalls = 0;
    const fetchMock = vi.fn().mockImplementation((input: string, init?: RequestInit) => {
      if (input === '/api/drill/due') {
        dueCalls += 1;
        return Promise.resolve(
          dueCalls === 1
            ? dueResponse(dueWords, dueWords.length)
            : jsonResponse({ error: { code: 'internal_error', message: 'Failed' } }, 500),
        );
      }
      if (input === '/api/patterns') return Promise.resolve(jsonResponse({ patterns: deck }));
      if (input === '/api/attempts') return Promise.resolve(attemptFor(init));
      throw new Error(`Unexpected request: ${input}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    stubAttemptIds();

    render(<PracticeDrillPage rng={() => 0} now={() => 100} />);
    await waitForStartEnabled();
    expect(screen.getByRole('radio', { name: 'Due Queue' })).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not load the due queue.');

    fireEvent.click(screen.getByRole('radio', { name: 'Free Practice' }));

    expect(screen.getByRole('radio', { name: 'Free Practice' })).toBeChecked();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));

    expect(await screen.findByRole('heading', { name: 'Question 1 of 5' })).toBeInTheDocument();
    expect(requests(fetchMock)).toEqual([
      'GET /api/drill/due',
      'GET /api/drill/due',
      'GET /api/patterns',
    ]);
  });

  it('shows a deck alert when the post-top-up reload fails and Retry restarts from GET /api/drill/due', async () => {
    const shortDeck = deck.slice(0, 2);
    let deckCalls = 0;
    const fetchMock = vi.fn().mockImplementation((input: string) => {
      if (input === '/api/drill/due') {
        return Promise.resolve(dueResponse(shortDeck, shortDeck.length));
      }
      if (input === '/api/patterns') {
        deckCalls += 1;
        if (deckCalls === 2) {
          return Promise.resolve(
            jsonResponse({ error: { code: 'internal_error', message: 'Failed' } }, 500),
          );
        }
        return Promise.resolve(
          jsonResponse({ patterns: deckCalls >= 4 ? deck : shortDeck }),
        );
      }
      if (input === '/api/drill/top-up') {
        return Promise.resolve(jsonResponse({ added: deck.slice(2) }, 201));
      }
      throw new Error(`Unexpected request: ${input}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<PracticeDrillPage rng={() => 0} />);
    await waitForStartEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not load the deck.');

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByRole('heading', { name: 'Question 1 of 5' })).toBeInTheDocument();
    expect(requests(fetchMock)).toEqual([
      'GET /api/drill/due',
      'GET /api/drill/due',
      'GET /api/patterns',
      'POST /api/drill/top-up',
      'GET /api/patterns',
      'GET /api/drill/due',
      'GET /api/patterns',
      'POST /api/drill/top-up',
      'GET /api/patterns',
    ]);
  });
});

describe('PracticeDrillPage answers and attempts', () => {
  function stubAttemptId() {
    const randomUUID = vi.fn().mockReturnValue('attempt-uuid-1');
    vi.stubGlobal('crypto', { randomUUID } as unknown as Crypto);
    return randomUUID;
  }

  function attemptResponse(status = 201) {
    return jsonResponse(
      {
        attempt: {
          id: 1,
          attemptId: 'attempt-uuid-1',
          patternId: 1,
          solved: true,
          solveTimeMs: 125,
          mode: 'mask',
          prompt: '_ _ A T E',
          createdAt: '2026-12-20T00:00:00.000Z',
        },
      },
      status,
    );
  }

  async function renderFreeReady(now: () => number = () => 100) {
    render(<PracticeDrillPage rng={() => 0} now={now} />);
    await waitForStartEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));
    await screen.findByRole('heading', { name: 'Question 1 of 5' });
  }

  it('keeps an empty answer retryable without stopping the timer, then shows immediate feedback', async () => {
    const saveRequest = deferred<Response>();
    const fetchMock = vi.fn().mockImplementation((input: string, init?: RequestInit) => {
      if (input === '/api/drill/due') return Promise.resolve(emptyDueResponse());
      if (input === '/api/patterns') return Promise.resolve(jsonResponse({ patterns: deck }));
      if (input === '/api/attempts') return saveRequest.promise;
      throw new Error(`Unexpected request: ${String(init?.method)} ${input}`);
    });
    const randomUUID = stubAttemptId();
    vi.stubGlobal('fetch', fetchMock);
    const clock = vi.fn().mockReturnValueOnce(250).mockReturnValueOnce(1375.4);

    await renderFreeReady(clock);

    fireEvent.click(screen.getByRole('button', { name: 'Submit answer' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter an answer.');
    expect(fetchMock.mock.calls.filter(([input]) => input === '/api/attempts')).toHaveLength(0);
    expect(clock).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: ' sLa\ttE ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit answer' }));

    expect(
      screen.getAllByRole('status').some((status) => status.textContent === 'Correct.'),
    ).toBe(true);
    expect(screen.getByLabelText('Your answer')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Submit answer' })).toBeDisabled();
    expect(clock).toHaveBeenCalledTimes(2);
    expect(randomUUID).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(
      String(fetchMock.mock.calls.find(([input]) => input === '/api/attempts')?.[1]?.body),
    );
    expect(payload).toEqual({
      attemptId: 'attempt-uuid-1',
      patternId: 1,
      solved: true,
      solveTimeMs: 1125,
      mode: 'mask',
      prompt: '_ _ A T E',
    });
    expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument();

    saveRequest.resolve(attemptResponse());
    expect(await screen.findByRole('button', { name: 'Next' })).toBeEnabled();
  });

  it('shows incorrect feedback immediately and retries a failed save with the frozen payload', async () => {
    let attemptCalls = 0;
    const fetchMock = vi.fn().mockImplementation((input: string, init?: RequestInit) => {
      if (input === '/api/drill/due') return Promise.resolve(emptyDueResponse());
      if (input === '/api/patterns') return Promise.resolve(jsonResponse({ patterns: deck }));
      if (input === '/api/attempts') {
        attemptCalls += 1;
        return Promise.resolve(
          attemptCalls === 1
            ? jsonResponse({ error: { code: 'internal_error', message: 'Failed' } }, 500)
            : attemptResponse(200),
        );
      }
      throw new Error(`Unexpected request: ${String(init?.method)} ${input}`);
    });
    const randomUUID = vi.fn().mockReturnValue('attempt-uuid-1');
    vi.stubGlobal('crypto', { randomUUID } as unknown as Crypto);
    vi.stubGlobal('fetch', fetchMock);
    const onAttemptConfirmed = vi.fn();
    render(
      <PracticeDrillPage
        rng={() => 0}
        now={() => 100}
        onAttemptConfirmed={onAttemptConfirmed}
      />,
    );
    await waitForStartEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));
    await screen.findByRole('heading', { name: 'Question 1 of 5' });
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'STALE' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit answer' }));

    expect(
      screen
        .getAllByRole('status')
        .some((status) => status.textContent === 'Incorrect. The word is SLATE.'),
    ).toBe(true);
    const saveError = await screen.findByRole('alert');
    expect(saveError).toHaveTextContent('Could not save this attempt.');
    expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument();
    expect(onAttemptConfirmed).not.toHaveBeenCalled();
    const firstPayload = JSON.parse(
      String(fetchMock.mock.calls.find(([input]) => input === '/api/attempts')?.[1]?.body),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('button', { name: 'Next' })).toBeEnabled();
    expect(onAttemptConfirmed).toHaveBeenCalledTimes(1);
    const attemptPayloads = fetchMock.mock.calls
      .filter(([input]) => input === '/api/attempts')
      .map(([, init]) => JSON.parse(String((init as RequestInit).body)));
    expect(firstPayload.solved).toBe(false);
    expect(attemptPayloads).toEqual([firstPayload, firstPayload]);
    expect(randomUUID).toHaveBeenCalledTimes(1);
  });

  it('calls the confirmed-attempt callback on both 201 and 200 confirmations', async () => {
    let attemptCalls = 0;
    const fetchMock = vi.fn().mockImplementation((input: string, init?: RequestInit) => {
      if (input === '/api/drill/due') return Promise.resolve(emptyDueResponse());
      if (input === '/api/patterns') return Promise.resolve(jsonResponse({ patterns: deck }));
      if (input === '/api/attempts') {
        attemptCalls += 1;
        return Promise.resolve(attemptFor(init, attemptCalls === 1 ? 201 : 200));
      }
      throw new Error(`Unexpected request: ${input}`);
    });
    stubAttemptIds();
    vi.stubGlobal('fetch', fetchMock);
    const onAttemptConfirmed = vi.fn();
    render(
      <PracticeDrillPage
        rng={() => 0}
        now={() => 100}
        onAttemptConfirmed={onAttemptConfirmed}
      />,
    );
    await waitForStartEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));
    await screen.findByRole('heading', { name: 'Question 1 of 5' });
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'SLATE' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit answer' }));

    await waitFor(() => expect(onAttemptConfirmed).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
    await screen.findByRole('heading', { name: 'Question 2 of 5' });
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'CRANE' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit answer' }));

    await waitFor(() => expect(onAttemptConfirmed).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole('button', { name: 'Next' })).toBeEnabled();
    expect(attemptCalls).toBe(2);
  });

  it('prevents a double submit from creating a second request or attempt ID', async () => {
    const saveRequest = deferred<Response>();
    const fetchMock = vi.fn().mockImplementation((input: string) => {
      if (input === '/api/drill/due') return Promise.resolve(emptyDueResponse());
      if (input === '/api/patterns') return Promise.resolve(jsonResponse({ patterns: deck }));
      if (input === '/api/attempts') return saveRequest.promise;
      throw new Error(`Unexpected request: ${input}`);
    });
    const randomUUID = stubAttemptId();
    vi.stubGlobal('fetch', fetchMock);

    await renderFreeReady();
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'SLATE' } });
    const form = screen.getByLabelText('Your answer').closest('form');
    if (!form) throw new Error('Expected the answer form.');
    fireEvent.submit(form);
    fireEvent.submit(form);

    expect(fetchMock.mock.calls.filter(([input]) => input === '/api/attempts')).toHaveLength(1);
    expect(randomUUID).toHaveBeenCalledTimes(1);
    saveRequest.resolve(attemptResponse());
    expect(await screen.findByRole('button', { name: 'Next' })).toBeEnabled();
  });

  it('does not allow Next or Retry when the pattern was deleted', async () => {
    const onAttemptConfirmed = vi.fn();
    const fetchMock = vi.fn().mockImplementation((input: string) => {
      if (input === '/api/drill/due') return Promise.resolve(emptyDueResponse());
      if (input === '/api/patterns') return Promise.resolve(jsonResponse({ patterns: deck }));
      if (input === '/api/attempts') {
        return Promise.resolve(
          jsonResponse({ error: { code: 'pattern_not_found', message: 'Gone' } }, 404),
        );
      }
      throw new Error(`Unexpected request: ${input}`);
    });
    stubAttemptId();
    vi.stubGlobal('fetch', fetchMock);

    render(
      <PracticeDrillPage rng={() => 0} onAttemptConfirmed={onAttemptConfirmed} />,
    );
    await waitForStartEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));
    await screen.findByRole('heading', { name: 'Question 1 of 5' });
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'SLATE' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit answer' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('This word was deleted.');
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Leave drill' })).toHaveAttribute('href', '#deck');
    expect(onAttemptConfirmed).not.toHaveBeenCalled();
  });

  it('shows the summary after the fifth confirmed attempt and never renders a sixth question', async () => {
    let attemptId = 0;
    const fetchMock = vi.fn().mockImplementation((input: string, init?: RequestInit) => {
      if (input === '/api/drill/due') return Promise.resolve(emptyDueResponse());
      if (input === '/api/patterns') return Promise.resolve(jsonResponse({ patterns: deck }));
      if (input === '/api/attempts') {
        attemptId += 1;
        return Promise.resolve(attemptFor(init));
      }
      throw new Error(`Unexpected request: ${input}`);
    });
    stubAttemptIds('attempt-uuid-');
    vi.stubGlobal('fetch', fetchMock);
    await renderFreeReady();

    const answers = ['SLATE', 'CRANE', 'ADOBE', 'PLANT', 'STONE'];
    for (let index = 0; index < answers.length; index += 1) {
      if (index > 0) await screen.findByRole('heading', { name: `Question ${index + 1} of 5` });
      fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: answers[index] } });
      fireEvent.click(screen.getByRole('button', { name: 'Submit answer' }));
      if (index < answers.length - 1) {
        fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
      }
    }

    expect(await screen.findByText('You got 5 of 5 correct.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Question/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Practice again' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to Deck' })).toHaveAttribute('href', '#deck');
    expect(fetchMock.mock.calls.filter(([input]) => input === '/api/attempts')).toHaveLength(5);
    expect(attemptId).toBe(5);

    fireEvent.click(screen.getByRole('button', { name: 'Practice again' }));

    await screen.findByRole('heading', { name: 'Question 1 of 5' });
    expect(fetchMock.mock.calls.filter(([input]) => input === '/api/patterns')).toHaveLength(2);
    expect(fetchMock.mock.calls.filter(([input]) => input === '/api/drill/due')).toHaveLength(1);
    expect(fetchMock.mock.calls.filter(([input]) => input === '/api/drill/top-up')).toHaveLength(0);
  });

  it('repeats Due Queue preparation on Practice again after a Due Queue summary', async () => {
    const due = deck.slice(0, 5);
    const dueWords = ['SLATE', 'CRANE', 'ADOBE', 'PLANT', 'STONE'];
    let dueCalls = 0;
    const fetchMock = vi.fn().mockImplementation((input: string, init?: RequestInit) => {
      if (input === '/api/drill/due') {
        dueCalls += 1;
        return Promise.resolve(dueResponse(due, due.length));
      }
      if (input === '/api/attempts') return Promise.resolve(attemptFor(init));
      throw new Error(`Unexpected request: ${input}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    stubAttemptIds();

    render(<PracticeDrillPage rng={() => 0} now={() => 100} />);
    await waitForStartEnabled();
    expect(screen.getByRole('radio', { name: 'Due Queue' })).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));
    await completeDueDrillWithWords(dueWords);
    expect(dueCalls).toBe(2);

    fireEvent.click(screen.getByRole('button', { name: 'Practice again' }));

    expect(await screen.findByRole('heading', { name: 'Question 1 of 5' })).toBeInTheDocument();
    expect(dueCalls).toBe(3);
    expect(requests(fetchMock).filter((request) => request.includes('/api/patterns'))).toEqual(
      [],
    );
    expect(requests(fetchMock).filter((request) => request.includes('/api/drill/top-up'))).toEqual(
      [],
    );
    expect(attemptPayloads(fetchMock)).toHaveLength(5);
  });

  it('returns to a Free Practice start screen when Practice again finds no due words', async () => {
    const due = deck.slice(0, 5);
    const dueWords = ['SLATE', 'CRANE', 'ADOBE', 'PLANT', 'STONE'];
    let dueCalls = 0;
    const fetchMock = vi.fn().mockImplementation((input: string, init?: RequestInit) => {
      if (input === '/api/drill/due') {
        dueCalls += 1;
        return Promise.resolve(
          dueCalls === 3 ? emptyDueResponse() : dueResponse(due, due.length),
        );
      }
      if (input === '/api/attempts') return Promise.resolve(attemptFor(init));
      throw new Error(`Unexpected request: ${input}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    stubAttemptIds();

    render(<PracticeDrillPage rng={() => 0} now={() => 100} />);
    await waitForStartEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));
    await completeDueDrillWithWords(dueWords);
    expect(screen.queryByRole('radio', { name: 'Due Queue' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Practice again' }));

    await waitFor(() =>
      expect(screen.getByRole('radio', { name: 'Free Practice' })).toBeChecked(),
    );
    expect(screen.getByRole('radio', { name: 'Due Queue' })).toBeDisabled();
    expect(screen.queryByRole('heading', { name: /Question/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start Practice Drill' })).toBeEnabled();
    expect(dueCalls).toBe(3);
    expect(requests(fetchMock).filter((request) => request.includes('/api/patterns'))).toEqual(
      [],
    );
  });

  it('invokes the refresh callback even when the attempt confirms after unmount', async () => {
    const saveRequest = deferred<Response>();
    const fetchMock = vi.fn().mockImplementation((input: string) => {
      if (input === '/api/drill/due') return Promise.resolve(emptyDueResponse());
      if (input === '/api/patterns') return Promise.resolve(jsonResponse({ patterns: deck }));
      if (input === '/api/attempts') return saveRequest.promise;
      throw new Error(`Unexpected request: ${input}`);
    });
    stubAttemptId();
    vi.stubGlobal('fetch', fetchMock);
    const onAttemptConfirmed = vi.fn();

    const { unmount } = render(
      <PracticeDrillPage rng={() => 0} now={() => 100} onAttemptConfirmed={onAttemptConfirmed} />,
    );
    await waitForStartEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));
    await screen.findByRole('heading', { name: 'Question 1 of 5' });
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'SLATE' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit answer' }));
    await waitFor(() =>
      expect(fetchMock.mock.calls.filter(([input]) => input === '/api/attempts')).toHaveLength(1),
    );

    unmount();
    expect(onAttemptConfirmed).not.toHaveBeenCalled();
    saveRequest.resolve(attemptResponse());

    await waitFor(() => expect(onAttemptConfirmed).toHaveBeenCalledTimes(1));
  });

  it('logs an anagram attempt with the exact shuffled prompt and solved value', async () => {
    const fetchMock = vi.fn().mockImplementation((input: string, init?: RequestInit) => {
      if (input === '/api/drill/due') return Promise.resolve(emptyDueResponse());
      if (input === '/api/patterns') return Promise.resolve(jsonResponse({ patterns: deck }));
      if (input === '/api/attempts') return Promise.resolve(attemptFor(init));
      throw new Error(`Unexpected request: ${input}`);
    });
    stubAttemptId();
    vi.stubGlobal('fetch', fetchMock);
    const clock = vi.fn().mockReturnValueOnce(100).mockReturnValueOnce(650);

    render(<PracticeDrillPage rng={() => 0.999} now={clock} />);
    await waitForStartEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));
    await screen.findByRole('heading', { name: 'Question 1 of 5' });
    expect(screen.getByText('R T A I N')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'train' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit answer' }));

    expect(await screen.findByRole('button', { name: 'Next' })).toBeEnabled();
    const payload = JSON.parse(
      String(fetchMock.mock.calls.find(([input]) => input === '/api/attempts')?.[1]?.body),
    );
    expect(payload).toEqual({
      attemptId: 'attempt-uuid-1',
      patternId: 6,
      solved: true,
      solveTimeMs: 550,
      mode: 'anagram',
      prompt: 'R T A I N',
    });
  });
});
