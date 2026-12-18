import { useCallback, useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { ApiError, deletePattern, fetchPatterns, type WordPattern } from '../api.ts';
import StatusMessage from '../components/StatusMessage.tsx';

const buttonClassName =
  'rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-700 disabled:cursor-not-allowed disabled:opacity-60';

export default function DeckPage() {
  const [patterns, setPatterns] = useState<WordPattern[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [selectedPattern, setSelectedPattern] = useState<WordPattern | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [feedback, setFeedback] = useState<{ role: 'status' | 'alert'; message: string } | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const requestId = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const deletingRef = useRef(false);
  const pendingFocusTarget = useRef<number | 'empty' | null>(null);

  const loadPatterns = useCallback(async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const currentRequestId = ++requestId.current;
    setLoading(true);
    setLoadError(false);

    try {
      const response = await fetchPatterns(controller.signal);
      if (controller.signal.aborted || currentRequestId !== requestId.current) return;
      setPatterns(response.patterns);
      setLoadError(false);
    } catch {
      if (controller.signal.aborted || currentRequestId !== requestId.current) return;
      setLoadError(true);
    } finally {
      if (!controller.signal.aborted && currentRequestId === requestId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const currentRequestId = ++requestId.current;
    controllerRef.current = controller;

    void fetchPatterns(controller.signal)
      .then((response) => {
        if (controller.signal.aborted || currentRequestId !== requestId.current) return;
        setPatterns(response.patterns);
      })
      .catch(() => {
        if (!controller.signal.aborted && currentRequestId === requestId.current) setLoadError(true);
      })
      .finally(() => {
        if (!controller.signal.aborted && currentRequestId === requestId.current) setLoading(false);
      });

    return () => {
      requestId.current += 1;
      controllerRef.current?.abort();
      controller.abort();
    };
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !selectedPattern) return;
    if (!dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    }
  }, [selectedPattern]);

  function closeDialog() {
    const dialog = dialogRef.current;
    if (dialog?.open) {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    }
    setSelectedPattern(null);
  }

  function handleDialogCancel(event: SyntheticEvent<HTMLDialogElement>) {
    event.preventDefault();
    if (!deletingRef.current) closeDialog();
  }

  async function confirmDelete() {
    if (!selectedPattern || deletingRef.current || !patterns) return;
    const deletedPattern = selectedPattern;
    const deletedIndex = patterns.findIndex(({ id }) => id === deletedPattern.id);
    deletingRef.current = true;
    setDeleting(true);
    setFeedback(null);

    try {
      await deletePattern(deletedPattern.id);
      const remaining = patterns.filter(({ id }) => id !== deletedPattern.id);
      pendingFocusTarget.current =
        remaining.length === 0 ? 'empty' : (remaining[deletedIndex]?.id ?? remaining[remaining.length - 1].id);
      setPatterns(remaining);
      setFeedback({ role: 'status', message: `${deletedPattern.word} deleted.` });
      closeDialog();
    } catch (error: unknown) {
      closeDialog();
      if (error instanceof ApiError && error.status === 404 && error.code === 'pattern_not_found') {
        setFeedback({ role: 'alert', message: 'That word is already gone.' });
        void loadPatterns();
      } else {
        setFeedback({ role: 'alert', message: 'Could not delete the word.' });
      }
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  }

  return (
    <section className="space-y-7">
      <div>
        <p className="text-sm font-semibold tracking-wide text-indigo-700 uppercase">Your saved words</p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-950">Deck</h1>
        <p className="mt-3 max-w-2xl text-slate-600">Review and manage the WordPatterns in your personal deck.</p>
      </div>

      {loading && <StatusMessage message="Loading your deck…" />}
      {deleting && <StatusMessage message="Deleting…" />}
      {loadError && (
        <StatusMessage role="alert" message="Could not load the deck." onRetry={() => void loadPatterns()} />
      )}
      {feedback && <StatusMessage role={feedback.role} message={feedback.message} />}
      {!loading && !loadError && patterns?.length === 0 && (
        <div
          ref={(element) => {
            if (element && pendingFocusTarget.current === 'empty') {
              element.focus();
              pendingFocusTarget.current = null;
            }
          }}
          tabIndex={-1}
          className="outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
        >
          <StatusMessage message="Your deck is empty. A Practice Drill will add five words from the Starter Pack." />
        </div>
      )}
      {!loadError && patterns && patterns.length > 0 && (
        <section aria-labelledby="deck-list-heading" className="space-y-3">
          <h2 id="deck-list-heading" className="text-xl font-bold text-slate-950">
            Saved words <span className="text-sm font-medium text-slate-500">({patterns.length})</span>
          </h2>
          <ul className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            {patterns.map((pattern) => (
              <li
                key={pattern.id}
                ref={(element) => {
                  if (element && pendingFocusTarget.current === pattern.id) {
                    element.focus();
                    pendingFocusTarget.current = null;
                  }
                }}
                tabIndex={-1}
                className="flex flex-col gap-4 p-4 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-600 sm:flex-row sm:items-start sm:justify-between sm:p-5"
              >
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <h3 className="break-all font-mono text-lg font-bold tracking-wide text-slate-950" title={pattern.word}>
                      {pattern.word}
                    </h3>
                    <span className="text-sm text-slate-600">Length: {pattern.length}</span>
                  </div>
                  <p className="break-words text-sm text-slate-700" title={pattern.clueNote ?? undefined}>
                    <span className="font-semibold">Clue Note:</span> {pattern.clueNote ?? '—'}
                  </p>
                  <p className="break-words text-sm text-slate-700" title={pattern.tag ?? undefined}>
                    <span className="font-semibold">Tag:</span> {pattern.tag ?? '—'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={deleting || loading}
                  onClick={() => {
                    setFeedback(null);
                    setSelectedPattern(pattern);
                  }}
                  className={`${buttonClassName} shrink-0`}
                >
                  Delete
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <dialog
        ref={dialogRef}
        aria-labelledby="delete-dialog-title"
        onCancel={handleDialogCancel}
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-950/40"
      >
        {selectedPattern && (
          <div className="space-y-5 p-6">
            <div>
              <h2 id="delete-dialog-title" className="text-xl font-bold text-slate-950">
                Delete {selectedPattern.word}?
              </h2>
              <p className="mt-3 text-sm text-slate-600">
                This also deletes its drill attempts and their stats.
              </p>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" disabled={deleting} onClick={closeDialog} className={buttonClassName}>
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void confirmDelete()}
                className="rounded-lg bg-rose-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-rose-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {deleting ? 'Deleting…' : 'Delete'}
              </button>
            </div>
          </div>
        )}
      </dialog>
    </section>
  );
}
