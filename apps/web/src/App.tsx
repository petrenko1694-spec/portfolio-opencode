import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchDueQueue } from './api.ts';
import SolverPage from './views/SolverPage.tsx';
import DeckPage from './views/DeckPage.tsx';
import PracticeDrillPage from './views/PracticeDrillPage.tsx';
import StatsPage from './views/StatsPage.tsx';
import { navigation, parseViewHash, type ViewName } from './lib/route.ts';

export default function App() {
  const [activeView, setActiveView] = useState<ViewName>(() => parseViewHash(window.location.hash));
  const [dueCount, setDueCount] = useState<number | null>(null);
  const mountedRef = useRef(false);
  const dueRequestIdRef = useRef(0);
  const dueAbortRef = useRef<AbortController | null>(null);

  const refreshDueCount = useCallback(() => {
    if (!mountedRef.current) return;

    dueAbortRef.current?.abort();
    const controller = new AbortController();
    dueAbortRef.current = controller;
    const requestId = ++dueRequestIdRef.current;
    setDueCount(null);

    void (async () => {
      try {
        const response = await fetchDueQueue(controller.signal);
        if (controller.signal.aborted || requestId !== dueRequestIdRef.current) return;
        setDueCount(response.dueCount);
      } catch {
        if (controller.signal.aborted || requestId !== dueRequestIdRef.current) return;
        setDueCount(null);
      } finally {
        if (requestId === dueRequestIdRef.current && dueAbortRef.current === controller) {
          dueAbortRef.current = null;
        }
      }
    })();
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const updateView = () => {
      setActiveView(parseViewHash(window.location.hash));
      refreshDueCount();
    };
    window.addEventListener('hashchange', updateView);
    refreshDueCount();

    return () => {
      mountedRef.current = false;
      window.removeEventListener('hashchange', updateView);
      dueAbortRef.current?.abort();
      dueAbortRef.current = null;
      dueRequestIdRef.current += 1;
    };
  }, [refreshDueCount]);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl flex-col gap-4 px-4 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <a href="#solver" className="text-lg font-bold tracking-tight text-slate-950">
            Clue &amp; Anagram Lab
          </a>
          <div className="flex flex-wrap items-center gap-3">
            {dueCount !== null && (
              <span className="rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-sm font-semibold text-indigo-900">
                {`Due Today: ${dueCount}`}
              </span>
            )}
            <nav aria-label="Main navigation" className="flex flex-wrap gap-2">
              {navigation.map(({ view, label }) => (
                <a
                  key={view}
                  href={`#${view}`}
                  aria-current={activeView === view ? 'page' : undefined}
                  className={`rounded-full px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-700 ${
                    activeView === view
                      ? 'bg-indigo-700 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-950'
                  }`}
                >
                  {label}
                </a>
              ))}
            </nav>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
        {activeView === 'solver' ? (
          <SolverPage />
        ) : activeView === 'deck' ? (
          <DeckPage />
        ) : activeView === 'practice' ? (
          <PracticeDrillPage onAttemptConfirmed={refreshDueCount} />
        ) : (
          <StatsPage />
        )}
      </main>
    </div>
  );
}
