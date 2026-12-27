import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import SolverPage from './SolverPage.tsx';

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const savedPattern = {
  id: 3,
  word: 'SLATE',
  length: 5,
  clueNote: null,
  tag: null,
  createdAt: '2026-12-18T00:00:00.000Z',
  boxLevel: 1,
  nextReviewAt: '2026-12-18T00:00:00.000Z',
};

function createFetchMock(
  options: {
    patterns?: () => Promise<Response>;
    search?: (url: string, init?: RequestInit) => Promise<Response>;
    save?: (init?: RequestInit) => Promise<Response>;
  } = {},
) {
  return vi.fn().mockImplementation((input: string, init?: RequestInit) => {
    if (input === '/api/patterns' && init?.method === 'POST') {
      return options.save?.(init) ?? Promise.resolve(jsonResponse({ pattern: savedPattern }, 201));
    }
    if (input === '/api/patterns') {
      return options.patterns?.() ?? Promise.resolve(jsonResponse({ patterns: [] }));
    }
    if (input.startsWith('/api/search')) {
      return options.search?.(input, init) ?? Promise.resolve(jsonResponse({ words: ['SLATE'], truncated: false }));
    }
    throw new Error(`Unexpected request: ${input}`);
  });
}

function searchForm() {
  return screen.getByRole('textbox', { name: 'Mask' }).closest('form') as HTMLFormElement;
}

async function showSearchResult(fetchMock = createFetchMock()) {
  vi.stubGlobal('fetch', fetchMock);
  render(<SolverPage />);
  await screen.findByText('Enter a mask, a letter pool, or both.');
  fireEvent.change(screen.getByRole('textbox', { name: 'Mask' }), { target: { value: ' a _ ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await screen.findByText('SLATE');
  return fetchMock;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

describe('SolverPage', () => {
  it('shows the idle prompt as status and submitted empty input as an alert without a request', async () => {
    const fetchMock = createFetchMock();
    vi.stubGlobal('fetch', fetchMock);

    render(<SolverPage />);

    const prompt = await screen.findByText('Enter a mask, a letter pool, or both.');
    expect(prompt.closest('[role="status"]')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a mask, a letter pool, or both.');

    fireEvent.change(screen.getByRole('textbox', { name: 'Mask' }), { target: { value: ' \t ' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Letter Pool' }), { target: { value: ' \n ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a mask, a letter pool, or both.');
    expect(fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/search'))).toHaveLength(0);
  });

  it('validates characters before length, while accepting a valid one-character query', async () => {
    const fetchMock = createFetchMock({
      search: async () => jsonResponse({ words: [], truncated: false }),
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<SolverPage />);
    await screen.findByText('Enter a mask, a letter pool, or both.');

    fireEvent.change(screen.getByRole('textbox', { name: 'Mask' }), {
      target: { value: `${'A'.repeat(16)}!` },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Search failed: invalid characters.');
    expect(fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/search'))).toHaveLength(0);

    fireEvent.change(screen.getByRole('textbox', { name: 'Mask' }), { target: { value: 'A'.repeat(16) } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Search failed: use at most 15 letters or positions.');
    expect(fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/search'))).toHaveLength(0);

    fireEvent.change(screen.getByRole('textbox', { name: 'Mask' }), { target: { value: '_' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(await screen.findByText('No words match these constraints.')).toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/search'))).toHaveLength(1);
    expect(fetchMock.mock.calls.find(([url]) => String(url).startsWith('/api/search'))?.[0]).toBe(
      '/api/search?mask=_',
    );
  });

  it('shows the loading state and ignores a late response from an older search', async () => {
    const first = deferred<Response>();
    const second = deferred<Response>();
    let searchCount = 0;
    const fetchMock = createFetchMock({
      search: () => (searchCount++ === 0 ? first.promise : second.promise),
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<SolverPage />);
    await screen.findByText('Enter a mask, a letter pool, or both.');

    fireEvent.change(screen.getByRole('textbox', { name: 'Mask' }), { target: { value: 'A_' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(screen.getByRole('button', { name: 'Searching…' })).toBeDisabled();

    fireEvent.change(screen.getByRole('textbox', { name: 'Mask' }), { target: { value: 'B_' } });
    fireEvent.submit(searchForm());
    second.resolve(jsonResponse({ words: ['BETA'], truncated: false }));
    expect(await screen.findByText('BETA')).toBeInTheDocument();
    first.resolve(jsonResponse({ words: ['ALFA'], truncated: false }));

    await waitFor(() => expect(screen.queryByText('ALFA')).not.toBeInTheDocument());
    expect(screen.queryByText('BETA')).toBeInTheDocument();
  });

  it('retries the same normalized search snapshot and hides stale results on failure', async () => {
    let count = 0;
    const fetchMock = createFetchMock({
      search: async () =>
        count++ === 0
          ? jsonResponse({ error: { code: 'internal_error', message: 'Unavailable' } }, 500)
          : jsonResponse({ words: ['SLATE'], truncated: false }),
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<SolverPage />);
    await screen.findByText('Enter a mask, a letter pool, or both.');

    fireEvent.change(screen.getByRole('textbox', { name: 'Mask' }), { target: { value: ' a _ ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Search failed.');
    fireEvent.change(screen.getByRole('textbox', { name: 'Mask' }), { target: { value: 'ZZ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByText('SLATE')).toBeInTheDocument();
    const searchUrls = fetchMock.mock.calls
      .map(([url]) => String(url))
      .filter((url) => url.startsWith('/api/search'));
    expect(searchUrls).toEqual(['/api/search?mask=A_', '/api/search?mask=A_']);
  });

  it('shows the truncation notice when the API reports more than 200 matches', async () => {
    const fetchMock = createFetchMock({
      search: async () => jsonResponse({ words: ['SLATE'], truncated: true }),
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<SolverPage />);
    await screen.findByText('Enter a mask, a letter pool, or both.');

    fireEvent.change(screen.getByRole('textbox', { name: 'Mask' }), { target: { value: 'S____' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));

    expect(await screen.findByText('Showing the first 200 words.')).toBeInTheDocument();
  });

  it('marks a word saved when the initial deck fetch includes it', async () => {
    const fetchMock = await showSearchResult(
      createFetchMock({ patterns: async () => jsonResponse({ patterns: [savedPattern] }) }),
    );

    expect(await screen.findByRole('button', { name: 'Save to Deck' })).toBeDisabled();
    expect(screen.getByText('Saved')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Saved' })).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url]) => url === '/api/patterns')).toBe(true);
  });

  it('silently continues searching when the saved deck cannot be loaded', async () => {
    const fetchMock = createFetchMock({
      patterns: async () => jsonResponse({ error: { code: 'internal_error', message: 'offline' } }, 500),
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<SolverPage />);

    await waitFor(() => expect(screen.queryByText('Loading saved words…')).not.toBeInTheDocument());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Letter Pool' }), { target: { value: 'A E P L T' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));

    expect(await screen.findByText('SLATE')).toBeInTheDocument();
    expect(screen.queryByText('Saved')).not.toBeInTheDocument();
  });

  it('saves blank optional fields as null, marks the word Saved, and restores focus to its result', async () => {
    const fetchMock = await showSearchResult();

    fireEvent.click(screen.getByRole('button', { name: 'Save to Deck' }));
    const form = screen.getByRole('form', { name: 'Save SLATE to your deck' });
    expect(within(form).getByText('SLATE')).toBeInTheDocument();
    expect(within(form).queryByRole('textbox', { name: 'Word' })).not.toBeInTheDocument();
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Saved to your deck.')).toBeInTheDocument();
    expect(screen.getByText('Saved')).toBeInTheDocument();
    expect(document.activeElement).toHaveTextContent('SLATE');
    const post = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'POST');
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ word: 'SLATE', clueNote: null, tag: null });
  });

  it('trims nonblank optional fields before sending the save request', async () => {
    const fetchMock = await showSearchResult();
    fireEvent.click(screen.getByRole('button', { name: 'Save to Deck' }));
    const form = screen.getByRole('form', { name: 'Save SLATE to your deck' });
    fireEvent.change(within(form).getByRole('textbox', { name: 'Clue Note' }), {
      target: { value: '  An anagram hub  ' },
    });
    fireEvent.change(within(form).getByRole('textbox', { name: 'Tag' }), {
      target: { value: '  Anagram-Family ' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));

    await screen.findByText('Saved to your deck.');
    const post = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'POST');
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({
      word: 'SLATE',
      clueNote: 'An anagram hub',
      tag: 'Anagram-Family',
    });
  });

  it('keeps form values for server validation errors and shows the required field copy', async () => {
    const fetchMock = await showSearchResult(
      createFetchMock({
        save: async () =>
          jsonResponse({ error: { code: 'invalid_clue_note', message: 'Invalid clue' } }, 400),
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save to Deck' }));
    const form = screen.getByRole('form', { name: 'Save SLATE to your deck' });
    fireEvent.change(within(form).getByRole('textbox', { name: 'Clue Note' }), {
      target: { value: '<b>hint</b>' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));

    expect(await within(form).findByRole('alert')).toHaveTextContent('Use at most 280 characters.');
    expect(within(form).getByRole('textbox', { name: 'Clue Note' })).toHaveValue('<b>hint</b>');
    expect(fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST')).toHaveLength(1);
  });

  it('shows tag validation copy and retains the entered Tag', async () => {
    await showSearchResult(
      createFetchMock({
        save: async () => jsonResponse({ error: { code: 'invalid_tag', message: 'Invalid tag' } }, 400),
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save to Deck' }));
    const form = screen.getByRole('form', { name: 'Save SLATE to your deck' });
    fireEvent.change(within(form).getByRole('textbox', { name: 'Tag' }), {
      target: { value: 'not a tag' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));

    expect(await within(form).findByRole('alert')).toHaveTextContent(
      'Use 1–30 lowercase letters, digits or single hyphens.',
    );
    expect(within(form).getByRole('textbox', { name: 'Tag' })).toHaveValue('not a tag');
  });

  it('keeps form values and allows retry after an unexpected save error', async () => {
    let saveCount = 0;
    const fetchMock = await showSearchResult(
      createFetchMock({
        save: async () =>
          saveCount++ === 0
            ? jsonResponse({ error: { code: 'internal_error', message: 'Unavailable' } }, 500)
            : jsonResponse({ pattern: savedPattern }, 201),
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save to Deck' }));
    const form = screen.getByRole('form', { name: 'Save SLATE to your deck' });
    fireEvent.change(within(form).getByRole('textbox', { name: 'Clue Note' }), {
      target: { value: 'A hint' },
    });
    fireEvent.change(within(form).getByRole('textbox', { name: 'Tag' }), {
      target: { value: 'crosswordese' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));

    expect(await within(form).findByRole('alert')).toHaveTextContent('Could not save the word.');
    expect(within(form).getByRole('textbox', { name: 'Clue Note' })).toHaveValue('A hint');
    expect(within(form).getByRole('textbox', { name: 'Tag' })).toHaveValue('crosswordese');
    expect(within(form).getByRole('button', { name: 'Save' })).toBeEnabled();

    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Saved to your deck.')).toBeInTheDocument();
    const postBodies = fetchMock.mock.calls
      .filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST')
      .map(([, init]) => JSON.parse(String((init as RequestInit).body)));
    expect(postBodies).toEqual([
      { word: 'SLATE', clueNote: 'A hint', tag: 'crosswordese' },
      { word: 'SLATE', clueNote: 'A hint', tag: 'crosswordese' },
    ]);
  });

  it('shows the generic save error when the network request rejects', async () => {
    await showSearchResult(
      createFetchMock({ save: async () => Promise.reject(new TypeError('Network unavailable')) }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save to Deck' }));
    const form = screen.getByRole('form', { name: 'Save SLATE to your deck' });
    fireEvent.change(within(form).getByRole('textbox', { name: 'Clue Note' }), {
      target: { value: 'A hint' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));

    expect(await within(form).findByRole('alert')).toHaveTextContent('Could not save the word.');
    expect(within(form).getByRole('textbox', { name: 'Clue Note' })).toHaveValue('A hint');
    expect(within(form).getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  it('marks a duplicate as saved, keeps the form open, and disables its save controls', async () => {
    await showSearchResult(
      createFetchMock({
        save: async () =>
          jsonResponse({ error: { code: 'duplicate_word', message: 'Already exists' } }, 409),
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save to Deck' }));
    const form = screen.getByRole('form', { name: 'Save SLATE to your deck' });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));

    expect(await within(form).findByRole('alert')).toHaveTextContent('That word is already in your deck.');
    expect(within(form).getByRole('textbox', { name: 'Clue Note' })).toBeDisabled();
    expect(within(form).getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.getByText('Saved')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save to Deck' })).toBeDisabled();
  });

  it('keeps the result mounted and restores focus if search is submitted during a save', async () => {
    const saveRequest = deferred<Response>();
    const fetchMock = await showSearchResult(
      createFetchMock({ save: () => saveRequest.promise }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save to Deck' }));
    const form = screen.getByRole('form', { name: 'Save SLATE to your deck' });
    fireEvent.submit(form);

    expect(screen.getByRole('button', { name: 'Search' })).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox', { name: 'Mask' }), { target: { value: 'A____' } });
    fireEvent.submit(searchForm());
    expect(fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/search'))).toHaveLength(1);

    saveRequest.resolve(jsonResponse({ pattern: savedPattern }, 201));
    expect(await screen.findByText('Saved to your deck.')).toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByText('SLATE').closest('li'));
  });

  it('allows padded maximum-length optional fields and sends their trimmed values', async () => {
    const fetchMock = await showSearchResult();
    fireEvent.click(screen.getByRole('button', { name: 'Save to Deck' }));
    const form = screen.getByRole('form', { name: 'Save SLATE to your deck' });
    const clueNote = `${' '.repeat(2)}${'c'.repeat(280)}${' '.repeat(2)}`;
    const tag = ` ${'a'.repeat(30)} `;

    fireEvent.change(within(form).getByRole('textbox', { name: 'Clue Note' }), {
      target: { value: clueNote },
    });
    fireEvent.change(within(form).getByRole('textbox', { name: 'Tag' }), {
      target: { value: tag },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));

    await screen.findByText('Saved to your deck.');
    const post = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'POST');
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({
      word: 'SLATE',
      clueNote: 'c'.repeat(280),
      tag: 'a'.repeat(30),
    });
  });

  it('cancels without saving and prevents overlapping save submissions', async () => {
    const saveRequest = deferred<Response>();
    const fetchMock = await showSearchResult(
      createFetchMock({ save: () => saveRequest.promise }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save to Deck' }));
    let form = screen.getByRole('form', { name: 'Save SLATE to your deck' });
    fireEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('form', { name: 'Save SLATE to your deck' })).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST')).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Save to Deck' }));
    form = screen.getByRole('form', { name: 'Save SLATE to your deck' });
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST')).toHaveLength(1);
    expect(within(form).getByRole('button', { name: 'Saving…' })).toBeDisabled();
    expect(within(form).getByRole('status')).toHaveTextContent('Saving…');
    saveRequest.resolve(jsonResponse({ pattern: savedPattern }, 201));
    expect(await screen.findByText('Saved to your deck.')).toBeInTheDocument();
  });
});
