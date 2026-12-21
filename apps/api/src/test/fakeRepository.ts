import type {
  NewSolveAttempt,
  NewWordPattern,
  Repository,
  SolveAttempt,
  StarterPackWord,
  WordPattern,
} from '../repositories/types.ts';
import { selectTopUpCandidates } from '../repositories/patterns.ts';

export interface FakeRepositoryOptions {
  initialPatterns?: readonly WordPattern[];
  initialAttempts?: readonly SolveAttempt[];
  starterPack?: readonly StarterPackWord[];
  // Injectable so tests can control createdAt and therefore the newest-first order.
  clock?: () => Date;
}

const MAX_INT4 = 2147483647;

function copyPattern(pattern: WordPattern): WordPattern {
  return { ...pattern };
}

function copyAttempt(attempt: SolveAttempt): SolveAttempt {
  return { ...attempt };
}

function newestFirst(a: WordPattern, b: WordPattern): number {
  const byCreatedAt = Date.parse(b.createdAt) - Date.parse(a.createdAt);
  return byCreatedAt !== 0 ? byCreatedAt : b.id - a.id;
}

// In-memory Repository that mirrors word/attempt_id uniqueness, ordering, top-up rules and
// the pattern-to-attempt cascade.
export function createFakeRepository(
  options: FakeRepositoryOptions = {},
): Repository & { listAttempts(): Promise<SolveAttempt[]> } {
  const clock = options.clock ?? (() => new Date());
  const patterns = (options.initialPatterns ?? []).map(copyPattern);
  const attempts = (options.initialAttempts ?? []).map(copyAttempt);
  const starterPack = options.starterPack ?? [];
  let nextPatternId = patterns.reduce((max, pattern) => Math.max(max, pattern.id), 0) + 1;
  let nextAttemptId = attempts.reduce((max, attempt) => Math.max(max, attempt.id), 0) + 1;

  function insertPattern(input: NewWordPattern): WordPattern {
    const pattern: WordPattern = {
      id: nextPatternId,
      word: input.word,
      length: input.word.length,
      clueNote: input.clueNote,
      tag: input.tag,
      createdAt: clock().toISOString(),
    };
    nextPatternId += 1;
    patterns.push(pattern);
    return pattern;
  }

  return {
    async listPatterns() {
      return patterns.map(copyPattern).sort(newestFirst);
    },

    async createPattern(input: NewWordPattern) {
      if (patterns.some((pattern) => pattern.word === input.word)) {
        return null;
      }

      return copyPattern(insertPattern(input));
    },

    async deletePattern(id: string) {
      const index = patterns.findIndex((pattern) => String(pattern.id) === id);
      if (index === -1) return false;

      const [deleted] = patterns.splice(index, 1);
      for (let attemptIndex = attempts.length - 1; attemptIndex >= 0; attemptIndex -= 1) {
        if (attempts[attemptIndex].patternId === deleted.id) attempts.splice(attemptIndex, 1);
      }
      return true;
    },

    async topUpDeck() {
      const existingWords = new Set(patterns.map((pattern) => pattern.word));
      const needed = Math.max(0, 5 - patterns.length);
      const candidates = selectTopUpCandidates(starterPack, existingWords, needed);
      return candidates.map((entry) => copyPattern(insertPattern(entry)));
    },

    async createAttempt(input: NewSolveAttempt) {
      const existing = attempts.find((attempt) => attempt.attemptId === input.attemptId);
      if (existing) {
        return { attempt: copyAttempt(existing), created: false };
      }

      if (input.patternId > MAX_INT4) {
        return null;
      }

      if (!patterns.some((pattern) => pattern.id === input.patternId)) {
        return null;
      }

      const attempt: SolveAttempt = {
        id: nextAttemptId,
        attemptId: input.attemptId,
        patternId: input.patternId,
        solved: input.solved,
        solveTimeMs: input.solveTimeMs,
        mode: input.mode,
        prompt: input.prompt,
        createdAt: clock().toISOString(),
      };
      nextAttemptId += 1;
      attempts.push(attempt);
      return { attempt: copyAttempt(attempt), created: true };
    },

    async listAttempts() {
      return attempts.map(copyAttempt);
    },
  };
}
