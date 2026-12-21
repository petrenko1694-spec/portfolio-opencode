import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { WordPattern } from '../api.ts';
import PracticeDrillPage from './PracticeDrillPage.tsx';

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function pattern(id: number, word: string): WordPattern {
  return {
    id,
    word,
    length: word.length,
    clueNote: null,
    tag: null,
    createdAt: '2026-12-20T00:00:00.000Z',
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

async function startShortDeckDrill(initialDeck: WordPattern[]) {
  let deckCalls = 0;
  const fetchMock = vi.fn().mockImplementation((input: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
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
  fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));
  await screen.findByRole('heading', { name: 'Question 1 of 5' });

  return fetchMock;
}

describe('PracticeDrillPage preparation', () => {
  it('starts a drill with a sufficient deck without calling top-up', async () => {
    const deckRequest = deferred<Response>();
    const fetchMock = vi.fn().mockImplementation((input: string) => {
      if (input === '/api/patterns') return deckRequest.promise;
      throw new Error(`Unexpected request: ${input}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<PracticeDrillPage rng={() => 0} />);
    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));

    expect(screen.getByText('Preparing your drill…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start Practice Drill' })).toBeDisabled();
    expect(requests(fetchMock)).toEqual(['GET /api/patterns']);

    deckRequest.resolve(jsonResponse({ patterns: deck }));

    expect(await screen.findByRole('heading', { name: 'Question 1 of 5' })).toBeInTheDocument();
    expect(screen.getByText('_ _ A T E')).toBeInTheDocument();
    expect(screen.getByLabelText('Your answer')).toHaveFocus();
    expect(requests(fetchMock)).toEqual(['GET /api/patterns']);
  });

  it('tops up an empty deck, reloads it and starts the drill', async () => {
    const fetchMock = await startShortDeckDrill([]);

    expect(requests(fetchMock)).toEqual([
      'GET /api/patterns',
      'POST /api/drill/top-up',
      'GET /api/patterns',
    ]);
  });

  it('tops up a short deck, reloads it and starts the drill', async () => {
    const fetchMock = await startShortDeckDrill(deck.slice(0, 2));

    expect(requests(fetchMock)).toEqual([
      'GET /api/patterns',
      'POST /api/drill/top-up',
      'GET /api/patterns',
    ]);
  });

  it('shows an alert and retries the whole chain after an initial deck load failure', async () => {
    let deckCalls = 0;
    const fetchMock = vi.fn().mockImplementation((input: string) => {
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
    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not load the deck.');
    expect(screen.queryByRole('heading', { name: /Question/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByRole('heading', { name: 'Question 1 of 5' })).toBeInTheDocument();
    expect(requests(fetchMock)).toEqual(['GET /api/patterns', 'GET /api/patterns']);
  });

  it('shows an alert and retries from the first deck load after a top-up failure', async () => {
    let deckCalls = 0;
    let topUpCalls = 0;
    const fetchMock = vi.fn().mockImplementation((input: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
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
    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not add Starter Pack words.');
    expect(screen.queryByRole('heading', { name: /Question/ })).not.toBeInTheDocument();
    expect(requests(fetchMock)).toEqual(['GET /api/patterns', 'POST /api/drill/top-up']);

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByRole('heading', { name: 'Question 1 of 5' })).toBeInTheDocument();
    expect(requests(fetchMock)).toEqual([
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
    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not load the deck.');
    expect(screen.queryByRole('heading', { name: /Question/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByRole('heading', { name: 'Question 1 of 5' })).toBeInTheDocument();
    expect(requests(fetchMock)).toEqual([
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
    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Not enough words to start a drill.');
    expect(screen.queryByRole('heading', { name: /Question/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start Practice Drill' })).toBeEnabled();
  });

  it('sends only one preparation request when Start is activated twice', () => {
    const fetchMock = vi.fn().mockImplementation(() => new Promise<Response>(() => {}));
    vi.stubGlobal('fetch', fetchMock);

    render(<PracticeDrillPage rng={() => 0} />);
    const startButton = screen.getByRole('button', { name: 'Start Practice Drill' });
    fireEvent.click(startButton);
    fireEvent.click(startButton);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('aborts preparation on unmount and ignores the late response', async () => {
    const deckRequest = deferred<Response>();
    let signal: AbortSignal | undefined;
    const fetchMock = vi.fn().mockImplementation((_input: string, init?: RequestInit) => {
      signal = init?.signal ?? undefined;
      return deckRequest.promise;
    });
    vi.stubGlobal('fetch', fetchMock);

    const { unmount } = render(<PracticeDrillPage rng={() => 0} />);
    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));
    await waitFor(() => expect(signal).toBeDefined());

    unmount();

    expect(signal?.aborted).toBe(true);
    deckRequest.resolve(jsonResponse({ patterns: deck }));
    await Promise.resolve();
    expect(screen.queryByRole('heading', { name: 'Question 1 of 5' })).not.toBeInTheDocument();
  });
});

describe('PracticeDrillPage answers and attempts', () => {
  function stubAttemptId() {
    const randomUUID = vi.fn().mockReturnValue('attempt-uuid-1');
    vi.stubGlobal('crypto', { randomUUID } as unknown as Crypto);
    return randomUUID;
  }

  function attemptResponse(status = 201) {
    return jsonResponse({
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
    }, status);
  }

  it('keeps an empty answer retryable without stopping the timer, then shows immediate feedback', async () => {
    const saveRequest = deferred<Response>();
    const fetchMock = vi.fn().mockImplementation((input: string, init?: RequestInit) => {
      if (input === '/api/patterns') return Promise.resolve(jsonResponse({ patterns: deck }));
      if (input === '/api/attempts') return saveRequest.promise;
      throw new Error(`Unexpected request: ${String(init?.method)} ${input}`);
    });
    const randomUUID = stubAttemptId();
    vi.stubGlobal('fetch', fetchMock);
    const clock = vi.fn().mockReturnValueOnce(250).mockReturnValueOnce(1375.4);

    render(<PracticeDrillPage rng={() => 0} now={clock} />);
    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));
    await screen.findByRole('heading', { name: 'Question 1 of 5' });

    fireEvent.click(screen.getByRole('button', { name: 'Submit answer' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter an answer.');
    expect(fetchMock.mock.calls.filter(([input]) => input === '/api/attempts')).toHaveLength(0);
    expect(clock).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: ' sLa\ttE ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit answer' }));

    expect(screen.getAllByRole('status').some((status) => status.textContent === 'Correct.')).toBe(true);
    expect(screen.getByLabelText('Your answer')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Submit answer' })).toBeDisabled();
    expect(clock).toHaveBeenCalledTimes(2);
    expect(randomUUID).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(String(fetchMock.mock.calls.find(([input]) => input === '/api/attempts')?.[1]?.body));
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
    render(<PracticeDrillPage rng={() => 0} now={() => 100} />);
    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));
    await screen.findByRole('heading', { name: 'Question 1 of 5' });
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'STALE' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit answer' }));

    expect(
      screen.getAllByRole('status').some((status) => status.textContent === 'Incorrect. The word is SLATE.'),
    ).toBe(true);
    const saveError = await screen.findByRole('alert');
    expect(saveError).toHaveTextContent('Could not save this attempt.');
    expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument();
    const firstPayload = JSON.parse(String(fetchMock.mock.calls.find(([input]) => input === '/api/attempts')?.[1]?.body));

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('button', { name: 'Next' })).toBeEnabled();
    const attemptPayloads = fetchMock.mock.calls
      .filter(([input]) => input === '/api/attempts')
      .map(([, init]) => JSON.parse(String((init as RequestInit).body)));
    expect(firstPayload.solved).toBe(false);
    expect(attemptPayloads).toEqual([firstPayload, firstPayload]);
    expect(randomUUID).toHaveBeenCalledTimes(1);
  });

  it('prevents a double submit from creating a second request or attempt ID', async () => {
    const saveRequest = deferred<Response>();
    const fetchMock = vi.fn().mockImplementation((input: string) => {
      if (input === '/api/patterns') return Promise.resolve(jsonResponse({ patterns: deck }));
      if (input === '/api/attempts') return saveRequest.promise;
      throw new Error(`Unexpected request: ${input}`);
    });
    const randomUUID = stubAttemptId();
    vi.stubGlobal('fetch', fetchMock);

    render(<PracticeDrillPage rng={() => 0} now={() => 100} />);
    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));
    await screen.findByRole('heading', { name: 'Question 1 of 5' });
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
    const fetchMock = vi.fn().mockImplementation((input: string) => {
      if (input === '/api/patterns') return Promise.resolve(jsonResponse({ patterns: deck }));
      if (input === '/api/attempts') {
        return Promise.resolve(jsonResponse({ error: { code: 'pattern_not_found', message: 'Gone' } }, 404));
      }
      throw new Error(`Unexpected request: ${input}`);
    });
    stubAttemptId();
    vi.stubGlobal('fetch', fetchMock);

    render(<PracticeDrillPage rng={() => 0} />);
    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));
    await screen.findByRole('heading', { name: 'Question 1 of 5' });
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'SLATE' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit answer' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('This word was deleted.');
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Leave drill' })).toHaveAttribute('href', '#deck');
  });

  it('shows the summary after the fifth confirmed attempt and never renders a sixth question', async () => {
    let attemptId = 0;
    const fetchMock = vi.fn().mockImplementation((input: string) => {
      if (input === '/api/patterns') return Promise.resolve(jsonResponse({ patterns: deck }));
      if (input === '/api/attempts') {
        attemptId += 1;
        return Promise.resolve(attemptResponse());
      }
      throw new Error(`Unexpected request: ${input}`);
    });
    vi.stubGlobal('crypto', { randomUUID: () => `attempt-uuid-${attemptId + 1}` } as unknown as Crypto);
    vi.stubGlobal('fetch', fetchMock);
    render(<PracticeDrillPage rng={() => 0} now={() => 100} />);
    fireEvent.click(screen.getByRole('button', { name: 'Start Practice Drill' }));

    const answers = ['SLATE', 'CRANE', 'ADOBE', 'PLANT', 'STONE'];
    for (let index = 0; index < answers.length; index += 1) {
      await screen.findByRole('heading', { name: `Question ${index + 1} of 5` });
      fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: answers[index] } });
      fireEvent.click(screen.getByRole('button', { name: 'Submit answer' }));
      if (index < answers.length - 1) {
        fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
        await screen.findByRole('heading', { name: `Question ${index + 2} of 5` });
        expect(screen.getByLabelText('Your answer')).toHaveFocus();
      }
    }

    expect(await screen.findByRole('status')).toHaveTextContent('You got 5 of 5 correct.');
    expect(screen.queryByRole('heading', { name: /Question/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Practice again' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to Deck' })).toHaveAttribute('href', '#deck');
    expect(fetchMock.mock.calls.filter(([input]) => input === '/api/attempts')).toHaveLength(5);
  });

  it('logs an anagram attempt with the exact shuffled prompt and solved value', async () => {
    const fetchMock = vi.fn().mockImplementation((input: string) => {
      if (input === '/api/patterns') return Promise.resolve(jsonResponse({ patterns: deck }));
      if (input === '/api/attempts') return Promise.resolve(attemptResponse());
      throw new Error(`Unexpected request: ${input}`);
    });
    stubAttemptId();
    vi.stubGlobal('fetch', fetchMock);
    const clock = vi.fn().mockReturnValueOnce(100).mockReturnValueOnce(650);

    render(<PracticeDrillPage rng={() => 0.999} now={clock} />);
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
