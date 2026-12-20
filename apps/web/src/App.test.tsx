import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import App from './App.tsx';

function patternsResponse() {
  return new Response(JSON.stringify({ patterns: [] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('App navigation', () => {
  it('uses Solver as the default and marks the active navigation link', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(patternsResponse()));
    window.location.hash = '';

    render(<App />);

    expect(screen.getByRole('heading', { level: 1, name: 'Solver' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Solver' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Deck' })).not.toHaveAttribute('aria-current');
    await screen.findByText('Enter a mask, a letter pool, or both.');
  });

  it('opens the hash view and follows later hash changes', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(patternsResponse()));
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

  it('keeps Stats as the only placeholder view', () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(patternsResponse()));
    window.location.hash = '#stats';

    render(<App />);

    expect(screen.getByRole('heading', { level: 1, name: 'Stats' })).toBeInTheDocument();
    expect(screen.getByText('This view is coming soon.')).toBeInTheDocument();
  });

  it('opens Solver for an unknown hash', () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(patternsResponse()));
    window.location.hash = '#not-a-view';

    render(<App />);

    expect(screen.getByRole('heading', { level: 1, name: 'Solver' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Solver' })).toHaveAttribute('aria-current', 'page');
  });
});
