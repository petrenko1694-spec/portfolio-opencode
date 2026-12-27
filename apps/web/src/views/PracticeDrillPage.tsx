import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ApiError,
  fetchDueQueue,
  fetchPatterns,
  saveAttempt,
  topUpDrill,
  type AttemptInput,
  type WordPattern,
} from '../api.ts';
import StatusMessage from '../components/StatusMessage.tsx';
import {
  buildDrillSession,
  buildDueQueueSession,
  calculateSolveTimeMs,
  createAttemptInput,
  normalizeAnswer,
  type DrillQuestion,
} from '../lib/drill.ts';

type PracticeMode = 'due' | 'free';
type PreparationError = 'due' | 'load' | 'top-up' | 'not-enough';
type ModeLoadStatus = 'loading' | 'ready' | 'error';
type SubmissionPhase = 'saving' | 'error' | 'deleted' | 'confirmed';

interface QuestionSubmission {
  payload: AttemptInput;
  phase: SubmissionPhase;
  feedback: string;
}

type DrillState =
  | { kind: 'start'; error: PreparationError | null; retryMode: PracticeMode | null }
  | { kind: 'preparing' }
  | {
      kind: 'question';
      mode: PracticeMode;
      questions: DrillQuestion[];
      index: number;
      correctCount: number;
      submission: QuestionSubmission | null;
    }
  | { kind: 'summary'; mode: PracticeMode; correctCount: number };

const buttonClassName =
  'rounded-lg bg-indigo-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-400';
const secondaryButtonClassName =
  'rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-700 disabled:cursor-not-allowed disabled:opacity-60';
const inputClassName =
  'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-slate-950 shadow-sm outline-none placeholder:text-slate-400 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-200 disabled:bg-slate-100';

interface PracticeDrillPageProps {
  rng?: () => number;
  now?: () => number;
  onAttemptConfirmed?: () => void;
}

function readMonotonicTime() {
  return performance.now();
}

export default function PracticeDrillPage({
  rng = Math.random,
  now = readMonotonicTime,
  onAttemptConfirmed,
}: PracticeDrillPageProps) {
  const [state, setState] = useState<DrillState>({
    kind: 'start',
    error: null,
    retryMode: null,
  });
  const [modeStatus, setModeStatus] = useState<ModeLoadStatus>('loading');
  const [selectedMode, setSelectedMode] = useState<PracticeMode>('free');
  const [dueDisabled, setDueDisabled] = useState(false);
  const [answer, setAnswer] = useState('');
  const [answerError, setAnswerError] = useState(false);
  const requestId = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const preparingRef = useRef(false);
  const answerInputRef = useRef<HTMLInputElement>(null);
  const aliveRef = useRef(false);
  const timerRef = useRef<{ question: DrillQuestion; startedAt: number } | null>(null);
  const submissionLockRef = useRef<{ question: DrillQuestion; payload: AttemptInput } | null>(null);
  const modeRequestIdRef = useRef(0);
  const modeAbortRef = useRef<AbortController | null>(null);

  const loadModes = useCallback(async () => {
    modeAbortRef.current?.abort();
    const controller = new AbortController();
    modeAbortRef.current = controller;
    const currentRequestId = ++modeRequestIdRef.current;
    const isStale = () =>
      controller.signal.aborted || currentRequestId !== modeRequestIdRef.current;

    try {
      const queue = await fetchDueQueue(controller.signal);
      if (isStale()) return;

      const hasDueWords = queue.dueCount > 0;
      setDueDisabled(!hasDueWords);
      setSelectedMode(hasDueWords ? 'due' : 'free');
      setModeStatus('ready');
    } catch {
      if (isStale()) return;
      setModeStatus('error');
    } finally {
      if (currentRequestId === modeRequestIdRef.current && modeAbortRef.current === controller) {
        modeAbortRef.current = null;
      }
    }
  }, []);

  const prepareDrill = useCallback(
    async (mode: PracticeMode) => {
      if (preparingRef.current) return;
      preparingRef.current = true;
      controllerRef.current?.abort();

      const controller = new AbortController();
      controllerRef.current = controller;
      const currentRequestId = ++requestId.current;
      const isStale = () => controller.signal.aborted || currentRequestId !== requestId.current;

      setState({ kind: 'preparing' });
      setAnswer('');
      setAnswerError(false);
      submissionLockRef.current = null;
      timerRef.current = null;

      const fail = (error: PreparationError) => {
        if (isStale()) return;
        setState({
          kind: 'start',
          error,
          retryMode: error === 'not-enough' ? null : mode,
        });
      };

      try {
        if (mode === 'free') {
          let deckPatterns: WordPattern[];
          try {
            deckPatterns = (await fetchPatterns(controller.signal)).patterns;
          } catch {
            fail('load');
            return;
          }
          if (isStale()) return;

          if (deckPatterns.length < 5) {
            try {
              await topUpDrill(controller.signal);
            } catch {
              fail('top-up');
              return;
            }
            if (isStale()) return;

            try {
              deckPatterns = (await fetchPatterns(controller.signal)).patterns;
            } catch {
              fail('load');
              return;
            }
            if (isStale()) return;
          }

          const questions = buildDrillSession(deckPatterns, rng);
          if (questions.length < 5) {
            fail('not-enough');
            return;
          }

          setState({
            kind: 'question',
            mode,
            questions,
            index: 0,
            correctCount: 0,
            submission: null,
          });
          return;
        }

        let duePatterns: WordPattern[];
        let dueCount: number;
        try {
          const queue = await fetchDueQueue(controller.signal);
          if (isStale()) return;
          duePatterns = queue.patterns;
          dueCount = queue.dueCount;
        } catch {
          fail('due');
          return;
        }

        if (dueCount === 0 || duePatterns.length === 0) {
          setDueDisabled(true);
          setSelectedMode('free');
          setState({ kind: 'start', error: null, retryMode: null });
          return;
        }

        if (duePatterns.length >= 5) {
          const questions = buildDueQueueSession(duePatterns, [], rng);
          if (questions.length < 5) {
            fail('not-enough');
            return;
          }

          setState({
            kind: 'question',
            mode,
            questions,
            index: 0,
            correctCount: 0,
            submission: null,
          });
          return;
        }

        let deckPatterns: WordPattern[];
        try {
          deckPatterns = (await fetchPatterns(controller.signal)).patterns;
        } catch {
          fail('load');
          return;
        }
        if (isStale()) return;

        if (deckPatterns.length < 5) {
          try {
            await topUpDrill(controller.signal);
          } catch {
            fail('top-up');
            return;
          }
          if (isStale()) return;

          try {
            deckPatterns = (await fetchPatterns(controller.signal)).patterns;
          } catch {
            fail('load');
            return;
          }
          if (isStale()) return;
        }

        const questions = buildDueQueueSession(duePatterns, deckPatterns, rng);
        if (questions.length < 5) {
          fail('not-enough');
          return;
        }

        setState({
          kind: 'question',
          mode,
          questions,
          index: 0,
          correctCount: 0,
          submission: null,
        });
      } finally {
        if (currentRequestId === requestId.current) {
          preparingRef.current = false;
          controllerRef.current = null;
        }
      }
    },
    [rng],
  );

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      requestId.current += 1;
      controllerRef.current?.abort();
      controllerRef.current = null;
      preparingRef.current = false;
    };
  }, []);

  useEffect(() => {
    void loadModes();
    return () => {
      modeAbortRef.current?.abort();
      modeAbortRef.current = null;
      modeRequestIdRef.current += 1;
    };
  }, [loadModes]);

  const currentQuestion = state.kind === 'question' ? state.questions[state.index] : null;

  useLayoutEffect(() => {
    if (currentQuestion && timerRef.current?.question !== currentQuestion) {
      timerRef.current = { question: currentQuestion, startedAt: now() };
    }
  }, [currentQuestion, now]);

  useEffect(() => {
    if (currentQuestion) answerInputRef.current?.focus();
  }, [currentQuestion]);

  const sendAttempt = useCallback(
    async (question: DrillQuestion, payload: AttemptInput) => {
      try {
        await saveAttempt(payload);
        onAttemptConfirmed?.();
        if (!aliveRef.current) return;

        setState((current) => {
          if (current.kind !== 'question' || current.questions[current.index] !== question) {
            return current;
          }
          const correctCount = current.correctCount + (payload.solved ? 1 : 0);
          if (current.index === current.questions.length - 1) {
            return { kind: 'summary', mode: current.mode, correctCount };
          }
          return {
            ...current,
            correctCount,
            submission: {
              payload,
              phase: 'confirmed',
              feedback: payload.solved ? 'Correct.' : `Incorrect. The word is ${question.word}.`,
            },
          };
        });
      } catch (error) {
        if (!aliveRef.current) return;
        const deleted = error instanceof ApiError && error.status === 404 && error.code === 'pattern_not_found';
        setState((current) => {
          if (current.kind !== 'question' || current.questions[current.index] !== question) {
            return current;
          }
          const previousFeedback =
            current.submission?.feedback ??
            (payload.solved ? 'Correct.' : `Incorrect. The word is ${question.word}.`);
          return {
            ...current,
            submission: {
              payload,
              phase: deleted ? 'deleted' : 'error',
              feedback: previousFeedback,
            },
          };
        });
      }
    },
    [onAttemptConfirmed],
  );

  function submitAnswer(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state.kind !== 'question' || !currentQuestion || state.submission) return;
    if (submissionLockRef.current?.question === currentQuestion) return;

    if (!normalizeAnswer(answer)) {
      setAnswerError(true);
      return;
    }

    const startedAt =
      timerRef.current?.question === currentQuestion ? timerRef.current.startedAt : now();
    if (!timerRef.current || timerRef.current.question !== currentQuestion) {
      timerRef.current = { question: currentQuestion, startedAt };
    }
    const solveTimeMs = calculateSolveTimeMs(startedAt, now());
    const payload = createAttemptInput(currentQuestion, crypto.randomUUID(), answer, solveTimeMs);
    submissionLockRef.current = { question: currentQuestion, payload };
    setAnswerError(false);
    setState({
      ...state,
      submission: {
        payload,
        phase: 'saving',
        feedback: payload.solved ? 'Correct.' : `Incorrect. The word is ${currentQuestion.word}.`,
      },
    });
    void sendAttempt(currentQuestion, payload);
  }

  function retryAttempt() {
    if (state.kind !== 'question' || state.submission?.phase !== 'error') return;
    setState({ ...state, submission: { ...state.submission, phase: 'saving' } });
    void sendAttempt(state.questions[state.index], state.submission.payload);
  }

  function goToNextQuestion() {
    if (state.kind !== 'question' || state.submission?.phase !== 'confirmed') return;
    const nextIndex = state.index + 1;
    setAnswer('');
    setAnswerError(false);
    submissionLockRef.current = null;
    setState({ ...state, index: nextIndex, submission: null });
  }

  function practiceAgain() {
    if (state.kind !== 'summary') return;
    void prepareDrill(state.mode);
  }

  function selectMode(mode: PracticeMode) {
    setSelectedMode(mode);
    setState((current) =>
      current.kind === 'start' && current.error !== null
        ? { ...current, error: null, retryMode: null }
        : current,
    );
  }

  const startPhase = state.kind === 'start' || state.kind === 'preparing';
  const modeLocked = modeStatus !== 'ready' || state.kind === 'preparing';
  const preparationError = state.kind === 'start' ? state.error : null;
  const preparationRetryMode =
    state.kind === 'start' && state.retryMode !== null ? state.retryMode : selectedMode;

  return (
    <section className="space-y-7">
      <div>
        <p className="text-sm font-semibold tracking-wide text-indigo-700 uppercase">Practice Drill</p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-950">Practice</h1>
        <p className="mt-3 max-w-2xl text-slate-600">
          Answer five Drill Prompts from your saved deck. A short deck is topped up from the Starter
          Pack first.
        </p>
      </div>

      {modeStatus === 'error' ? (
        <section
          aria-labelledby="practice-start-heading"
          className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
        >
          <h2 id="practice-start-heading" className="text-xl font-bold text-slate-950">
            Start a Drill Session
          </h2>
          <StatusMessage
            role="alert"
            message="Could not load the due queue."
            onRetry={() => {
              setModeStatus('loading');
              void loadModes();
            }}
          />
        </section>
      ) : (
        startPhase && (
          <section
            aria-labelledby="practice-start-heading"
            className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
          >
            <h2 id="practice-start-heading" className="text-xl font-bold text-slate-950">
              Start a Drill Session
            </h2>
            <p className="max-w-2xl text-slate-600">
              Each question shows a Mask or an anagram Drill Prompt. Answer all five to finish the
              Drill Session.
            </p>

            {modeStatus === 'loading' ? (
              <StatusMessage message="Loading due queue…" />
            ) : (
              state.kind === 'preparing' && <StatusMessage message="Preparing your drill…" />
            )}
            {preparationError === 'due' && (
              <StatusMessage
                role="alert"
                message="Could not load the due queue."
                onRetry={() => void prepareDrill(preparationRetryMode)}
              />
            )}
            {preparationError === 'load' && (
              <StatusMessage
                role="alert"
                message="Could not load the deck."
                onRetry={() => void prepareDrill(preparationRetryMode)}
              />
            )}
            {preparationError === 'top-up' && (
              <StatusMessage
                role="alert"
                message="Could not add Starter Pack words."
                onRetry={() => void prepareDrill(preparationRetryMode)}
              />
            )}
            {preparationError === 'not-enough' && (
              <StatusMessage role="alert" message="Not enough words to start a drill." />
            )}

            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold text-slate-800">Practice mode</legend>
              <div className="flex flex-wrap gap-3">
                <label
                  className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold ${
                    selectedMode === 'due'
                      ? 'border-indigo-600 bg-indigo-50 text-indigo-900'
                      : 'border-slate-300 bg-white text-slate-700'
                  } ${modeLocked || dueDisabled ? 'cursor-not-allowed opacity-60' : ''}`}
                >
                  <input
                    type="radio"
                    name="practice-mode"
                    value="due"
                    checked={selectedMode === 'due'}
                    onChange={() => selectMode('due')}
                    disabled={modeLocked || dueDisabled}
                    className="h-4 w-4 accent-indigo-700"
                  />
                  Due Queue
                </label>
                <label
                  className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold ${
                    selectedMode === 'free'
                      ? 'border-indigo-600 bg-indigo-50 text-indigo-900'
                      : 'border-slate-300 bg-white text-slate-700'
                  } ${modeLocked ? 'cursor-not-allowed opacity-60' : ''}`}
                >
                  <input
                    type="radio"
                    name="practice-mode"
                    value="free"
                    checked={selectedMode === 'free'}
                    onChange={() => selectMode('free')}
                    disabled={modeLocked}
                    className="h-4 w-4 accent-indigo-700"
                  />
                  Free Practice
                </label>
              </div>
            </fieldset>

            <button
              type="button"
              onClick={() => void prepareDrill(selectedMode)}
              disabled={modeLocked}
              className={buttonClassName}
            >
              Start Practice Drill
            </button>
          </section>
        )
      )}

      {state.kind === 'question' && currentQuestion && (
        <section
          aria-labelledby="practice-question-heading"
          className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
        >
          <p className="text-sm font-semibold tracking-wide text-indigo-700 uppercase">Drill Prompt</p>
          <h2 id="practice-question-heading" className="text-xl font-bold text-slate-950">
            Question {state.index + 1} of 5
          </h2>
          <p className="break-all font-mono text-2xl font-bold tracking-[0.25em] text-slate-950">
            {currentQuestion.prompt}
          </p>
          <form onSubmit={submitAnswer} className="space-y-4">
            <div>
              <label htmlFor="drill-answer" className="block text-sm font-semibold text-slate-800">
                Your answer
              </label>
              <input
                id="drill-answer"
                name="answer"
                type="text"
                ref={answerInputRef}
                value={answer}
                onChange={(event) => {
                  setAnswer(event.target.value);
                  setAnswerError(false);
                }}
                autoComplete="off"
                disabled={state.submission !== null}
                aria-describedby={answerError ? 'answer-error' : undefined}
                className={inputClassName}
              />
            </div>
            {answerError && (
              <p id="answer-error" role="alert" className="text-sm font-medium text-rose-800">
                Enter an answer.
              </p>
            )}
            {state.submission && <StatusMessage message={state.submission.feedback} />}
            {state.submission?.phase === 'saving' && (
              <StatusMessage message="Saving your attempt…" />
            )}
            {state.submission?.phase === 'error' && (
              <StatusMessage
                role="alert"
                message="Could not save this attempt."
                onRetry={retryAttempt}
              />
            )}
            {state.submission?.phase === 'deleted' && (
              <StatusMessage role="alert" message="This word was deleted." />
            )}
            <div className="flex flex-wrap gap-3">
              <button type="submit" disabled={state.submission !== null} className={buttonClassName}>
                Submit answer
              </button>
              {state.submission?.phase === 'confirmed' && (
                <button type="button" onClick={goToNextQuestion} className={buttonClassName}>
                  Next
                </button>
              )}
              <a href="#deck" className={`${secondaryButtonClassName} inline-flex items-center`}>
                Leave drill
              </a>
            </div>
          </form>
        </section>
      )}

      {state.kind === 'summary' && (
        <section
          aria-labelledby="practice-summary-heading"
          className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
        >
          <h2 id="practice-summary-heading" className="text-xl font-bold text-slate-950">
            Drill Summary
          </h2>
          <StatusMessage message={`You got ${state.correctCount} of 5 correct.`} />
          <div className="flex flex-wrap gap-3">
            <button type="button" onClick={practiceAgain} className={buttonClassName}>
              Practice again
            </button>
            <a href="#deck" className={`${secondaryButtonClassName} inline-flex items-center`}>
              Back to Deck
            </a>
          </div>
        </section>
      )}
    </section>
  );
}
