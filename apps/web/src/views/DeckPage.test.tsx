import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DeckPage from './DeckPage.tsx';

function pattern(id: number, word: string, extra: Partial<{
  length: number;
  clueNote: string | null;
  tag: string | null;
}> = {}) {
  const createdAt = `2026-12-18T00:00:0${id}.000Z`;
  return {
    id,
    word,
    length: extra.length ?? word.length,
    clueNote: extra.clueNote ?? null,
    tag: extra.tag ?? null,
    createdAt,
    boxLevel: 1,
    nextReviewAt: createdAt,
  };
}

function patternsResponse(patterns: ReturnType<typeof pattern>[], status = 200) {
  return new Response(JSON.stringify({ patterns }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function errorResponse(code: string, message: string, status: number) {
  return new Response(JSON.stringify({ error: { code, message } }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function deleteDialog(word: string) {
  return screen.getByRole('dialog', { name: `Delete ${word}?` });
}

describe('DeckPage', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('shows loading and then the newest-first deck with text content', async () => {
    let resolveFetch: ((response: Response) => void) | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(
        () =>
          new Promise<Response>((resolve) => {
            resolveFetch = resolve;
          }),
      ),
    );
    render(<DeckPage />);

    expect(screen.getByRole('status')).toHaveTextContent('Loading your deck…');
    resolveFetch?.(
      patternsResponse([
        pattern(7, 'SLATE', { clueNote: '<b>crossword staple</b>', tag: 'crosswordese' }),
        pattern(4, 'ABLE'),
      ]),
    );

    const rows = await screen.findAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('SLATE');
    expect(rows[0]).toHaveTextContent('Length: 5');
    expect(rows[0]).toHaveTextContent('<b>crossword staple</b>');
    expect(rows[0]).toHaveTextContent('crosswordese');
    expect(rows[0].querySelector('b')).not.toBeInTheDocument();
    expect(rows[1]).toHaveTextContent('ABLE');
  });

  it('shows a load error and retries the deck request', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(patternsResponse([pattern(1, 'ABLE')]));
    vi.stubGlobal('fetch', fetchMock);
    render(<DeckPage />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not load the deck.');
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));

    expect(await screen.findByRole('listitem')).toHaveTextContent('ABLE');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('shows the empty deck state and makes it focusable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(patternsResponse([])));
    render(<DeckPage />);

    const emptyState = await screen.findByText(
      'Your deck is empty. A Practice Drill will add five words from the Starter Pack.',
    );
    expect(emptyState.closest('[tabindex="-1"]')).toBeInTheDocument();
  });

  it('announces delete loading and disables delete controls until the API confirms', async () => {
    let resolveDelete: ((response: Response) => void) | undefined;
    const deleteResponse = new Promise<Response>((resolve) => {
      resolveDelete = resolve;
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(patternsResponse([pattern(1, 'ABLE')]))
      .mockReturnValueOnce(deleteResponse);
    vi.stubGlobal('fetch', fetchMock);
    render(<DeckPage />);
    const row = await screen.findByRole('listitem');

    fireEvent.click(within(row).getByRole('button', { name: 'Delete' }));
    const dialog = deleteDialog('ABLE');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));

    expect(screen.getByRole('status')).toHaveTextContent('Deleting…');
    expect(within(dialog).getByRole('button', { name: 'Deleting…' })).toBeDisabled();
    expect(within(row).getByRole('button', { name: 'Delete' })).toBeDisabled();

    resolveDelete?.(new Response(null, { status: 204 }));
    await waitFor(() => expect(screen.queryByRole('listitem')).not.toBeInTheDocument());
  });

  it('cancels without a request, then confirms deletion and focuses the next row', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(patternsResponse([pattern(3, 'THIRD'), pattern(2, 'SECOND'), pattern(1, 'FIRST')]))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    render(<DeckPage />);
    await screen.findAllByRole('listitem');

    fireEvent.click(within(screen.getAllByRole('listitem')[0]).getByRole('button', { name: 'Delete' }));
    const dialog = deleteDialog('THIRD');
    expect(within(dialog).getByText('This also deletes its drill attempts and their stats.')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fireEvent.click(within(screen.getAllByRole('listitem')[0]).getByRole('button', { name: 'Delete' }));
    fireEvent.click(within(deleteDialog('THIRD')).getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(fetchMock).toHaveBeenLastCalledWith('/api/patterns/3', { method: 'DELETE' });
    expect(await screen.findByRole('status')).toHaveTextContent('THIRD deleted.');
    expect(screen.queryByText('THIRD', { selector: 'h3' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('SECOND');
    expect(document.activeElement).toBe(screen.getAllByRole('listitem')[0]);
  });

  it('focuses the preceding row after deleting the last row', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(patternsResponse([pattern(2, 'SECOND'), pattern(1, 'FIRST')]))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    render(<DeckPage />);
    await screen.findAllByRole('listitem');

    const lastRow = screen.getAllByRole('listitem')[1];
    fireEvent.click(within(lastRow).getByRole('button', { name: 'Delete' }));
    fireEvent.click(within(deleteDialog('FIRST')).getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('listitem')));
    expect(document.activeElement).toHaveTextContent('SECOND');
  });

  it('focuses the empty state after deleting the only row', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(patternsResponse([pattern(1, 'ABLE')]))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    render(<DeckPage />);
    await screen.findAllByRole('listitem');

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(within(deleteDialog('ABLE')).getByRole('button', { name: 'Delete' }));

    const emptyState = await screen.findByText(
      'Your deck is empty. A Practice Drill will add five words from the Starter Pack.',
    );
    await waitFor(() => expect(document.activeElement).toBe(emptyState.closest('[tabindex="-1"]')));
  });

  it('shows a 404 message and refreshes the deck', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(patternsResponse([pattern(1, 'ABLE')]))
      .mockResolvedValueOnce(errorResponse('pattern_not_found', 'Not found', 404))
      .mockResolvedValueOnce(patternsResponse([pattern(2, 'SLATE')]));
    vi.stubGlobal('fetch', fetchMock);
    render(<DeckPage />);
    await screen.findAllByRole('listitem');

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(within(deleteDialog('ABLE')).getByRole('button', { name: 'Delete' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('That word is already gone.');
    expect(await screen.findByRole('listitem')).toHaveTextContent('SLATE');
    expect(fetchMock).toHaveBeenNthCalledWith(3, '/api/patterns', { signal: expect.any(AbortSignal) });
  });

  it('shows a generic delete error and keeps the row', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(patternsResponse([pattern(1, 'ABLE')]))
      .mockResolvedValueOnce(errorResponse('internal_error', 'Failure', 500));
    vi.stubGlobal('fetch', fetchMock);
    render(<DeckPage />);
    await screen.findAllByRole('listitem');

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(within(deleteDialog('ABLE')).getByRole('button', { name: 'Delete' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not delete the word.');
    expect(screen.getByRole('listitem')).toHaveTextContent('ABLE');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
