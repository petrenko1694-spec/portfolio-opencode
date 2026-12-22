import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import App from './App.tsx';

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function createFetchMock() {
  return vi.fn((input: RequestInfo | URL) => {
    const url = String(input);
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

describe('App navigation', () => {
  it('uses Solver as the default and marks the active navigation link', async () => {
    vi.stubGlobal('fetch', createFetchMock());
    window.location.hash = '';

    render(<App />);

    expect(screen.getByRole('heading', { level: 1, name: 'Solver' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Solver' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Deck' })).not.toHaveAttribute('aria-current');
    await screen.findByText('Enter a mask, a letter pool, or both.');
  });

  it('opens the hash view and follows later hash changes', async () => {
    vi.stubGlobal('fetch', createFetchMock());
    window.location.hash = '#deck';

    render(<App />);

    expect(screen.getByRole('heading', { level: 1, name: 'Deck' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Deck' })).toHaveAttribute('aria-current', 'page');

    window.location.hash = '#practice';
    fireEvent(window, new HashChangeEvent('hashchange'));

    expect(await screen.findByRole('heading', { level: 1, name: 'Practice' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Practice' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: 'Start Practice Drill' })).toBeInTheDocument();
  });

  it('renders the Stats view from GET /api/stats', async () => {
    const fetchMock = createFetchMock();
    vi.stubGlobal('fetch', fetchMock);
    window.location.hash = '#stats';

    render(<App />);

    expect(screen.getByRole('heading', { level: 1, name: 'Stats' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Stats' })).toHaveAttribute('aria-current', 'page');
    await screen.findByText('No attempts yet. Run a Practice Drill to see stats.');
    expect(fetchMock).toHaveBeenCalledWith('/api/stats', { signal: expect.any(AbortSignal) });
  });

  it('requests stats again when returning to the Stats view', async () => {
    const fetchMock = createFetchMock();
    vi.stubGlobal('fetch', fetchMock);
    window.location.hash = '#stats';

    render(<App />);
    await screen.findByText('No attempts yet. Run a Practice Drill to see stats.');
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/stats')).toHaveLength(1);

    window.location.hash = '#deck';
    fireEvent(window, new HashChangeEvent('hashchange'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Deck' })).toBeInTheDocument();

    window.location.hash = '#stats';
    fireEvent(window, new HashChangeEvent('hashchange'));
    await screen.findByText('No attempts yet. Run a Practice Drill to see stats.');
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/stats')).toHaveLength(2);
  });

  it('opens Solver for an unknown hash', () => {
    vi.stubGlobal('fetch', createFetchMock());
    window.location.hash = '#not-a-view';

    render(<App />);

    expect(screen.getByRole('heading', { level: 1, name: 'Solver' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Solver' })).toHaveAttribute('aria-current', 'page');
  });
});
