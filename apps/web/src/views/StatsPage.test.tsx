import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { StatsResponse } from '../api.ts';
import StatsPage from './StatsPage.tsx';

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function statsResponse(overrides: Partial<StatsResponse> = {}) {
  const stats: StatsResponse = {
    byLength: [
      { length: 2, attempts: 4, solved: 3, accuracy: 0.75, averageSolveTimeMs: 2400 },
      { length: 3, attempts: 2, solved: 0, accuracy: 0, averageSolveTimeMs: null },
    ],
    byTag: [
      { tag: 'alpha', attempts: 4, solved: 3, accuracy: 0.75, averageSolveTimeMs: 2400 },
    ],
    mostMissed: [
      {
        patternId: 9,
        word: 'QXZ',
        unsolvedCount: 2,
        lastAttemptAt: '2026-12-21T10:00:03.000Z',
      },
    ],
    untaggedWords: 2,
    ...overrides,
  };
  return jsonResponse(stats);
}

function errorResponse(code: string, message: string, status: number) {
  return jsonResponse({ error: { code, message } }, status);
}

describe('StatsPage', () => {
  it('shows a loading status, then charts, the untagged note and Most-Missed rows', async () => {
    let resolveFetch: ((response: Response) => void) | undefined;
    const fetchMock = vi.fn().mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    render(<StatsPage />);

    expect(screen.getByRole('heading', { level: 1, name: 'Stats' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Loading stats…');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    resolveFetch?.(statsResponse());

    const lengthTable = await screen.findByRole('table', {
      name: 'Accuracy and average solve time by word length',
    });
    const lengthRows = within(lengthTable).getAllByRole('row');
    expect(lengthRows).toHaveLength(3);
    expect(within(lengthRows[1]).getByRole('rowheader', { name: '2' })).toBeInTheDocument();
    expect(within(lengthRows[1]).getByText('4')).toBeInTheDocument();
    expect(within(lengthRows[1]).getByText('3')).toBeInTheDocument();
    expect(within(lengthRows[1]).getByText('75%')).toBeInTheDocument();
    expect(within(lengthRows[1]).getByText('2.4 s')).toBeInTheDocument();
    expect(within(lengthRows[2]).getByRole('rowheader', { name: '3' })).toBeInTheDocument();
    expect(within(lengthRows[2]).getByText('0%')).toBeInTheDocument();
    expect(within(lengthRows[2]).getByText('—')).toBeInTheDocument();

    const tagTable = await screen.findByRole('table', {
      name: 'Accuracy and average solve time by Tag',
    });
    const tagRows = within(tagTable).getAllByRole('row');
    expect(tagRows).toHaveLength(2);
    expect(within(tagRows[1]).getByRole('rowheader', { name: 'alpha' })).toBeInTheDocument();
    expect(within(tagRows[1]).getByText('75%')).toBeInTheDocument();
    expect(within(tagRows[1]).getByText('2.4 s')).toBeInTheDocument();

    const untaggedNote = screen.getByText(
      'Words without a Tag are not included in the Tag chart.',
    );
    expect(untaggedNote.closest('[role="status"]')).toBeInTheDocument();

    expect(screen.getByRole('heading', { name: 'Most-Missed Words' })).toBeInTheDocument();
    expect(screen.getByText('QXZ')).toBeInTheDocument();
    expect(screen.getByText('Unsolved: 2')).toBeInTheDocument();
    const lastAttempt = screen.getByText('2026-12-21T10:00:03.000Z');
    expect(lastAttempt.tagName).toBe('TIME');
    expect(lastAttempt).toHaveAttribute('dateTime', '2026-12-21T10:00:03.000Z');

    expect(fetchMock).toHaveBeenCalledWith('/api/stats', { signal: expect.any(AbortSignal) });
  });

  it('shows only the empty state when there are no attempts', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        statsResponse({ byLength: [], byTag: [], mostMissed: [], untaggedWords: 3 }),
      ),
    );
    render(<StatsPage />);

    const emptyMessage = await screen.findByText(
      'No attempts yet. Run a Practice Drill to see stats.',
    );
    expect(emptyMessage.closest('[role="status"]')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Accuracy by word length' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Accuracy by Tag' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Most-Missed Words' })).not.toBeInTheDocument();
    expect(
      screen.queryByText('Words without a Tag are not included in the Tag chart.'),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('No missed words yet.')).not.toBeInTheDocument();
  });

  it('shows the untagged note without a Tag table or bars when every attempt is untagged', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(statsResponse({ byTag: [], untaggedWords: 2, mostMissed: [] })),
    );
    render(<StatsPage />);

    expect(
      await screen.findByRole('table', { name: 'Accuracy and average solve time by word length' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Accuracy and average solve time by Tag' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('table')).toHaveLength(1);
    expect(screen.getAllByRole('list', { hidden: true })).toHaveLength(1);

    const untaggedNote = screen.getByText(
      'Words without a Tag are not included in the Tag chart.',
    );
    expect(untaggedNote.closest('[role="status"]')).toBeInTheDocument();
    const noMissed = screen.getByText('No missed words yet.');
    expect(noMissed.closest('[role="status"]')).toBeInTheDocument();
  });

  it('omits the untagged note when every saved word has a Tag', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(statsResponse({ untaggedWords: 0 })),
    );
    render(<StatsPage />);

    expect(
      await screen.findByRole('table', { name: 'Accuracy and average solve time by Tag' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Words without a Tag are not included in the Tag chart.'),
    ).not.toBeInTheDocument();
  });

  it('shows an alert on load failure, hides stats while retrying, and retries on demand', async () => {
    let resolveRetry: ((response: Response) => void) | undefined;
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(errorResponse('internal_error', 'Failure', 500))
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveRetry = resolve;
          }),
      );
    vi.stubGlobal('fetch', fetchMock);
    render(<StatsPage />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not load stats.');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByText('75%')).not.toBeInTheDocument();

    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
    expect(screen.getByRole('status')).toHaveTextContent('Loading stats…');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    resolveRetry?.(statsResponse());
    expect(
      await screen.findByRole('table', { name: 'Accuracy and average solve time by word length' }),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenLastCalledWith('/api/stats', { signal: expect.any(AbortSignal) });
  });

  it('aborts and ignores a late response after unmount', async () => {
    let resolveFetch: ((response: Response) => void) | undefined;
    let capturedSignal: AbortSignal | undefined;
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      capturedSignal = init?.signal ?? undefined;
      return new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const { unmount } = render(<StatsPage />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(capturedSignal?.aborted).toBe(false);

    unmount();
    expect(capturedSignal?.aborted).toBe(true);

    resolveFetch?.(statsResponse());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  });
});
