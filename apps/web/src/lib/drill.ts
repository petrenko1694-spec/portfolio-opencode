import type { AttemptInput, DrillMode, WordPattern } from '../api.ts';

export interface DrillQuestion {
  patternId: number;
  word: string;
  mode: DrillMode;
  prompt: string;
}

const SESSION_SIZE = 5;
const MAX_SOLVE_TIME_MS = 600000;

// rng returns a number in [0, 1) like Math.random. Values outside that range are clamped
// so a test double can never produce an out-of-bounds position.
function randomIndex(rng: () => number, size: number): number {
  const value = Math.floor(rng() * size);
  if (!Number.isFinite(value)) return 0;
  return Math.min(size - 1, Math.max(0, value));
}

export function createMaskPrompt(word: string, rng: () => number): string {
  const letters = [...word.toUpperCase()];
  const hiddenCount = Math.max(1, Math.floor(letters.length / 2));
  const positions = letters.map((_, index) => index);

  // Partial Fisher-Yates: only the hidden positions need to be shuffled.
  for (let i = 0; i < hiddenCount; i += 1) {
    const j = i + randomIndex(rng, positions.length - i);
    [positions[i], positions[j]] = [positions[j], positions[i]];
  }

  const hidden = new Set(positions.slice(0, hiddenCount));
  return letters.map((letter, index) => (hidden.has(index) ? '_' : letter)).join(' ');
}

// Returns null when every letter is identical, because no anagram can differ from the word.
export function createAnagramPrompt(word: string, rng: () => number): string | null {
  const upperWord = word.toUpperCase();
  const letters = [...upperWord];
  if (new Set(letters).size <= 1) return null;

  for (let i = letters.length - 1; i > 0; i -= 1) {
    const j = randomIndex(rng, i + 1);
    [letters[i], letters[j]] = [letters[j], letters[i]];
  }

  // A bounded fallback: when the shuffle produced the identity order, swap the first
  // letter with the first later letter that differs. No retry loop is needed.
  if (letters.join('') === upperWord) {
    const differentIndex = letters.findIndex((letter, index) => index > 0 && letter !== letters[0]);
    if (differentIndex > 0) {
      [letters[0], letters[differentIndex]] = [letters[differentIndex], letters[0]];
    }
  }

  return letters.join(' ');
}

function createQuestion(pattern: WordPattern, rng: () => number): DrillQuestion {
  const word = pattern.word.toUpperCase();
  const selectedMode: DrillMode = rng() < 0.5 ? 'mask' : 'anagram';

  if (selectedMode === 'anagram') {
    const prompt = createAnagramPrompt(word, rng);
    if (prompt !== null) return { patternId: pattern.id, word, mode: 'anagram', prompt };
  }

  return { patternId: pattern.id, word, mode: 'mask', prompt: createMaskPrompt(word, rng) };
}

function buildQuestions(patterns: readonly WordPattern[], rng: () => number): DrillQuestion[] {
  return patterns.map((pattern) => createQuestion(pattern, rng));
}

// Chooses five distinct patterns without replacement and builds one question for each.
// A short deck returns no session; the view decides that a drill cannot start.
export function buildDrillSession(
  patterns: readonly WordPattern[],
  rng: () => number,
): DrillQuestion[] {
  if (patterns.length < SESSION_SIZE) return [];

  const pool = [...patterns];
  for (let i = 0; i < SESSION_SIZE; i += 1) {
    const j = i + randomIndex(rng, pool.length - i);
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }

  return buildQuestions(pool.slice(0, SESSION_SIZE), rng);
}

// Due words come first in the API's due order. Remaining slots are filled with
// randomly shuffled, distinct saved words that are not already due.
export function buildDueQueueSession(
  duePatterns: readonly WordPattern[],
  savedPatterns: readonly WordPattern[],
  rng: () => number,
): DrillQuestion[] {
  const chosenIds = new Set<number>();
  const chosenWords = new Set<string>();
  const due: WordPattern[] = [];

  for (const pattern of duePatterns) {
    const normalizedWord = pattern.word.toUpperCase();
    if (chosenIds.has(pattern.id) || chosenWords.has(normalizedWord)) continue;
    chosenIds.add(pattern.id);
    chosenWords.add(normalizedWord);
    due.push(pattern);
    if (due.length === SESSION_SIZE) break;
  }

  const needed = SESSION_SIZE - due.length;
  const fillerPool = savedPatterns.filter(
    (pattern) =>
      !chosenIds.has(pattern.id) && !chosenWords.has(pattern.word.toUpperCase()),
  );
  if (fillerPool.length < needed) return [];

  for (let i = 0; i < needed; i += 1) {
    const j = i + randomIndex(rng, fillerPool.length - i);
    [fillerPool[i], fillerPool[j]] = [fillerPool[j], fillerPool[i]];
  }

  return buildQuestions([...due, ...fillerPool.slice(0, needed)], rng);
}

export function normalizeAnswer(value: string): string {
  return value.replace(/\s/g, '').toUpperCase();
}

export function calculateSolveTimeMs(startedAt: number, submittedAt: number): number {
  return Math.min(MAX_SOLVE_TIME_MS, Math.max(0, Math.round(submittedAt - startedAt)));
}

export function createAttemptInput(
  question: Pick<DrillQuestion, 'patternId' | 'word' | 'mode' | 'prompt'>,
  attemptId: string,
  answer: string,
  solveTimeMs: number,
): AttemptInput {
  return {
    attemptId,
    patternId: question.patternId,
    solved: normalizeAnswer(answer) === question.word.toUpperCase(),
    solveTimeMs,
    mode: question.mode,
    prompt: question.prompt,
  };
}
