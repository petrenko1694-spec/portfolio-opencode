import { useEffect, useState } from 'react';
import SolverPage from './views/SolverPage.tsx';
import DeckPage from './views/DeckPage.tsx';
import { navigation, parseViewHash, type ViewName } from './lib/route.ts';

function PlaceholderPage({ view }: { view: Exclude<ViewName, 'solver'> }) {
  const title = view === 'deck' ? 'Deck' : view === 'practice' ? 'Practice' : 'Stats';

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
      <h1 className="text-2xl font-bold tracking-tight text-slate-950">{title}</h1>
      <p className="mt-3 text-slate-600">This view is coming soon.</p>
    </section>
  );
}

export default function App() {
  const [activeView, setActiveView] = useState<ViewName>(() => parseViewHash(window.location.hash));

  useEffect(() => {
    const updateView = () => setActiveView(parseViewHash(window.location.hash));
    window.addEventListener('hashchange', updateView);
    return () => window.removeEventListener('hashchange', updateView);
  }, []);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl flex-col gap-4 px-4 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <a href="#solver" className="text-lg font-bold tracking-tight text-slate-950">
            Clue &amp; Anagram Lab
          </a>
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
      </header>
      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
        {activeView === 'solver' ? (
          <SolverPage />
        ) : activeView === 'deck' ? (
          <DeckPage />
        ) : (
          <PlaceholderPage view={activeView} />
        )}
      </main>
    </div>
  );
}
