import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, fetchPatterns, savePattern, searchWords, type SearchQuery } from '../api.ts';
import StatusMessage from '../components/StatusMessage.tsx';
import {
  EMPTY_SEARCH_MESSAGE,
  validateSearch,
} from '../lib/search.ts';

type SearchState =
  | { kind: 'idle' }
  | { kind: 'emptySubmitted' }
  | { kind: 'invalid'; message: string }
  | { kind: 'loading'; query: SearchQuery }
  | { kind: 'success'; words: string[]; truncated: boolean }
  | { kind: 'error'; query: SearchQuery };

interface SaveFeedback {
  role: 'status' | 'alert';
  message: string;
}

const inputClassName =
  'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-slate-950 shadow-sm outline-none placeholder:text-slate-400 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-200 disabled:bg-slate-100';
const buttonClassName =
  'rounded-lg bg-indigo-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-400';
const secondaryButtonClassName =
  'rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-700';

export default function SolverPage() {
  const [mask, setMask] = useState('');
  const [letters, setLetters] = useState('');
  const [searchState, setSearchState] = useState<SearchState>({ kind: 'idle' });
  const [savedWords, setSavedWords] = useState<Set<string>>(() => new Set());
  const [deckLoading, setDeckLoading] = useState(true);
  const [selectedWord, setSelectedWord] = useState<string | null>(null);
  const [clueNote, setClueNote] = useState('');
  const [tag, setTag] = useState('');
  const [saveFeedback, setSaveFeedback] = useState<SaveFeedback | null>(null);
  const [saving, setSaving] = useState(false);
  const [focusAfterSave, setFocusAfterSave] = useState<string | null>(null);
  const searchRequestId = useRef(0);
  const searchController = useRef<AbortController | null>(null);
  const savingRef = useRef(false);
  const resultRefs = useRef(new Map<string, HTMLLIElement>());
  const lastSearch = useRef<SearchQuery | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    void fetchPatterns(controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        setSavedWords((current) => new Set([...current, ...response.patterns.map(({ word }) => word)]));
      })
      .catch(() => {
        // A failed deck lookup must not block search or show unverified Saved markers.
      })
      .finally(() => {
        if (!controller.signal.aborted) setDeckLoading(false);
      });

    return () => {
      searchController.current?.abort();
      controller.abort();
    };
  }, []);

  useEffect(() => {
    if (focusAfterSave) resultRefs.current.get(focusAfterSave)?.focus();
  }, [focusAfterSave]);

  async function runSearch(query: SearchQuery) {
    searchController.current?.abort();
    const controller = new AbortController();
    searchController.current = controller;
    const requestId = ++searchRequestId.current;
    lastSearch.current = query;
    setSelectedWord(null);
    setSaveFeedback(null);
    setSearchState({ kind: 'loading', query });

    try {
      const response = await searchWords(query, controller.signal);
      if (requestId !== searchRequestId.current) return;
      setSearchState({ kind: 'success', words: response.words, truncated: response.truncated });
    } catch {
      if (controller.signal.aborted || requestId !== searchRequestId.current) return;
      setSearchState({ kind: 'error', query });
    } finally {
      if (requestId === searchRequestId.current) searchController.current = null;
    }
  }

  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingRef.current) return;

    const validation = validateSearch(mask, letters);
    if (!validation.valid) {
      searchController.current?.abort();
      searchController.current = null;
      searchRequestId.current += 1;
      setSelectedWord(null);
      setSaveFeedback(null);
      setSearchState(
        validation.message === EMPTY_SEARCH_MESSAGE
          ? { kind: 'emptySubmitted' }
          : { kind: 'invalid', message: validation.message },
      );
      return;
    }

    void runSearch(validation.query);
  }

  function openSaveForm(word: string) {
    setSelectedWord(word);
    setClueNote('');
    setTag('');
    setSaveFeedback(null);
  }

  function closeSaveForm() {
    setSelectedWord(null);
    setSaveFeedback(null);
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedWord || savingRef.current || savedWords.has(selectedWord)) return;

    savingRef.current = true;
    setSaving(true);
    setSaveFeedback(null);

    try {
      const response = await savePattern({
        word: selectedWord,
        clueNote: clueNote.trim() || null,
        tag: tag.trim() || null,
      });
      setSavedWords((current) => new Set(current).add(response.pattern.word));
      setSelectedWord(null);
      setSaveFeedback({ role: 'status', message: 'Saved to your deck.' });
      setFocusAfterSave(response.pattern.word);
    } catch (error: unknown) {
      if (error instanceof ApiError && error.code === 'duplicate_word') {
        setSavedWords((current) => new Set(current).add(selectedWord));
        setSaveFeedback({ role: 'alert', message: 'That word is already in your deck.' });
      } else if (error instanceof ApiError && error.code === 'invalid_clue_note') {
        setSaveFeedback({ role: 'alert', message: 'Use at most 280 characters.' });
      } else if (error instanceof ApiError && error.code === 'invalid_tag') {
        setSaveFeedback({
          role: 'alert',
          message: 'Use 1–30 lowercase letters, digits or single hyphens.',
        });
      } else {
        setSaveFeedback({ role: 'alert', message: 'Could not save the word.' });
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  const isSearching = searchState.kind === 'loading';
  const selectedIsSaved = selectedWord !== null && savedWords.has(selectedWord);
  const results = searchState.kind === 'success' ? searchState.words : [];

  return (
    <section className="space-y-7">
      <div>
        <p className="text-sm font-semibold tracking-wide text-indigo-700 uppercase">Word puzzle helper</p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-950">Solver</h1>
        <p className="mt-3 max-w-2xl text-slate-600">
          Search the word list with a positional Mask, a Letter Pool, or both.
        </p>
      </div>

      <form
        onSubmit={handleSearch}
        className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-2 sm:p-6"
      >
        <div>
          <label htmlFor="mask" className="block text-sm font-semibold text-slate-800">
            Mask
          </label>
          <input
            id="mask"
            name="mask"
            type="text"
            value={mask}
            onChange={(event) => setMask(event.target.value)}
            placeholder="_ A _ _ T"
            autoComplete="off"
            className={inputClassName}
          />
        </div>
        <div>
          <label htmlFor="letters" className="block text-sm font-semibold text-slate-800">
            Letter Pool
          </label>
          <input
            id="letters"
            name="letters"
            type="text"
            value={letters}
            onChange={(event) => setLetters(event.target.value)}
            placeholder="A E P L T"
            autoComplete="off"
            className={inputClassName}
          />
        </div>
        <div className="sm:col-span-2">
          <button type="submit" disabled={isSearching || saving} className={buttonClassName}>
            {isSearching ? 'Searching…' : 'Search'}
          </button>
        </div>
      </form>

      {deckLoading && <StatusMessage message="Loading saved words…" />}
      {selectedWord === null && saveFeedback && (
        <StatusMessage role={saveFeedback.role} message={saveFeedback.message} />
      )}

      {searchState.kind === 'idle' && <StatusMessage message={EMPTY_SEARCH_MESSAGE} />}
      {searchState.kind === 'emptySubmitted' && (
        <StatusMessage role="alert" message={EMPTY_SEARCH_MESSAGE} />
      )}
      {searchState.kind === 'invalid' && <StatusMessage role="alert" message={searchState.message} />}
      {searchState.kind === 'loading' && <StatusMessage message="Searching…" />}
      {searchState.kind === 'error' && (
        <StatusMessage
          role="alert"
          message="Search failed."
          onRetry={() => void runSearch(lastSearch.current ?? searchState.query)}
        />
      )}
      {searchState.kind === 'success' && searchState.truncated && (
        <StatusMessage message="Showing the first 200 words." />
      )}
      {searchState.kind === 'success' && results.length === 0 && (
        <StatusMessage message="No words match these constraints." />
      )}

      {results.length > 0 && (
        <section aria-labelledby="results-heading" className="space-y-3">
          <h2 id="results-heading" className="text-xl font-bold text-slate-950">
            Search results <span className="text-sm font-medium text-slate-500">({results.length})</span>
          </h2>
          <ul className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            {results.map((word) => {
              const isSaved = savedWords.has(word);
              return (
                <li
                  key={word}
                  ref={(element) => {
                    if (element) resultRefs.current.set(word, element);
                    else resultRefs.current.delete(word);
                  }}
                  tabIndex={-1}
                  className={`flex flex-col gap-3 p-4 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-600 ${
                    selectedWord === word
                      ? 'sm:items-stretch'
                      : 'sm:flex-row sm:items-center sm:justify-between'
                  }`}
                >
                  <span className="break-all font-mono text-lg font-bold tracking-wide text-slate-900">
                    {word}
                  </span>
                  <div className="flex items-center gap-3">
                    {isSaved && <span className="text-sm font-semibold text-emerald-800">Saved</span>}
                    <button
                      type="button"
                      disabled={isSaved || (selectedWord !== null && selectedWord !== word)}
                      onClick={() => openSaveForm(word)}
                      className={secondaryButtonClassName}
                    >
                      Save to Deck
                    </button>
                  </div>
                  {selectedWord === word && (
                    <form
                      aria-label={`Save ${word} to your deck`}
                      onSubmit={handleSave}
                      className="grid w-full gap-4 rounded-xl bg-slate-50 p-4 sm:grid-cols-2"
                    >
                      <div className="sm:col-span-2">
                        <span className="block text-sm font-semibold text-slate-800">Word</span>
                        <p className="mt-1 font-mono font-bold text-slate-950">{word}</p>
                      </div>
                      <div>
                        <label htmlFor={`clue-note-${word}`} className="block text-sm font-semibold text-slate-800">
                          Clue Note
                        </label>
                        <input
                          id={`clue-note-${word}`}
                          name="clueNote"
                          type="text"
                          value={clueNote}
                          disabled={saving || selectedIsSaved}
                          onChange={(event) => {
                            setClueNote(event.target.value);
                            setSaveFeedback(null);
                          }}
                          className={inputClassName}
                        />
                      </div>
                      <div>
                        <label htmlFor={`tag-${word}`} className="block text-sm font-semibold text-slate-800">
                          Tag
                        </label>
                        <input
                          id={`tag-${word}`}
                          name="tag"
                          type="text"
                          value={tag}
                          disabled={saving || selectedIsSaved}
                          onChange={(event) => {
                            setTag(event.target.value);
                            setSaveFeedback(null);
                          }}
                          className={inputClassName}
                        />
                      </div>
                      {saving && <span role="status" className="sr-only">Saving…</span>}
                      {saveFeedback && (
                        <StatusMessage
                          role={saveFeedback.role}
                          message={saveFeedback.message}
                          className="sm:col-span-2"
                        />
                      )}
                      <div className="flex flex-wrap gap-2 sm:col-span-2">
                        <button
                          type="submit"
                          disabled={saving || selectedIsSaved}
                          className={buttonClassName}
                        >
                          {saving ? 'Saving…' : 'Save'}
                        </button>
                        <button type="button" onClick={closeSaveForm} className={secondaryButtonClassName}>
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </section>
  );
}
