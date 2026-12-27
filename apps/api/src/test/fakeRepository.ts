import type {
  LengthStatsGroup,
  MostMissedWord,
  NewSolveAttempt,
  NewWordPattern,
  Repository,
  SolveAttempt,
  StarterPackWord,
  Stats,
  TagStatsGroup,
  WordPattern,
} from '../repositories/types.ts';
import { selectTopUpCandidates } from '../repositories/patterns.ts';
import { toStatsGroup, type StatsTotals } from '../repositories/stats.ts';

export interface FakeRepositoryOptions {
  initialPatterns?: readonly WordPattern[];
  initialAttempts?: readonly SolveAttempt[];
  starterPack?: readonly StarterPackWord[];
  // Injectable so tests can control createdAt and therefore the newest-first order.
  clock?: () => Date;
}

const MAX_INT4 = 2147483647;
const HOUR_MS = 60 * 60 * 1000;

// Exact wait before a word is due again after a solved attempt, by previous Box Level.
const SOLVED_REVIEW_DELAY_HOURS: Record<number, number> = {
  1: 24,
  2: 72,
  3: 168,
  4: 336,
  5: 720,
};

function copyPattern(pattern: WordPattern): WordPattern {
  return { ...pattern };
}

function applyAttemptSchedule(pattern: WordPattern, attempt: SolveAttempt): void {
  if (!attempt.solved) {
    pattern.boxLevel = 1;
    pattern.nextReviewAt = attempt.createdAt;
    return;
  }

  const previousBox = pattern.boxLevel;
  const delayHours = SOLVED_REVIEW_DELAY_HOURS[previousBox] ?? SOLVED_REVIEW_DELAY_HOURS[5];
  pattern.boxLevel = Math.min(5, previousBox + 1);
  pattern.nextReviewAt = new Date(
    Date.parse(attempt.createdAt) + delayHours * HOUR_MS,
  ).toISOString();
}

function copyAttempt(attempt: SolveAttempt): SolveAttempt {
  return { ...attempt };
}

function newestFirst(a: WordPattern, b: WordPattern): number {
  const byCreatedAt = Date.parse(b.createdAt) - Date.parse(a.createdAt);
  return byCreatedAt !== 0 ? byCreatedAt : b.id - a.id;
}

// Matches Postgres `COLLATE "C"`: plain code-unit order, independent of the host locale.
function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function addAttemptTotals(totals: StatsTotals | undefined, attempt: SolveAttempt): StatsTotals {
  const next = totals ?? { attempts: 0, solved: 0, solvedTimeSumMs: 0 };
  next.attempts += 1;
  if (attempt.solved) {
    next.solved += 1;
    next.solvedTimeSumMs += attempt.solveTimeMs;
  }
  return next;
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
    const timestamp = clock().toISOString();
    const pattern: WordPattern = {
      id: nextPatternId,
      word: input.word,
      length: input.word.length,
      clueNote: input.clueNote,
      tag: input.tag,
      createdAt: timestamp,
      boxLevel: 1,
      nextReviewAt: timestamp,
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

    async getDueQueue() {
      const nowMs = clock().getTime();
      const due = patterns
        .filter((pattern) => Date.parse(pattern.nextReviewAt) <= nowMs)
        .sort((a, b) => {
          if (a.boxLevel !== b.boxLevel) return a.boxLevel - b.boxLevel;
          const reviewDiff = Date.parse(a.nextReviewAt) - Date.parse(b.nextReviewAt);
          if (reviewDiff !== 0) return reviewDiff;
          return a.id - b.id;
        });
      return {
        patterns: due.slice(0, 10).map(copyPattern),
        dueCount: due.length,
      };
    },

    async createAttempt(input: NewSolveAttempt) {
      const existing = attempts.find((attempt) => attempt.attemptId === input.attemptId);
      if (existing) {
        return { attempt: copyAttempt(existing), created: false };
      }

      if (input.patternId > MAX_INT4) {
        return null;
      }

      const pattern = patterns.find((entry) => entry.id === input.patternId);
      if (!pattern) {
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
      applyAttemptSchedule(pattern, attempt);
      return { attempt: copyAttempt(attempt), created: true };
    },

    async listAttempts() {
      return attempts.map(copyAttempt);
    },

    async getStats(): Promise<Stats> {
      const patternById = new Map(patterns.map((pattern) => [pattern.id, pattern]));
      const joined = attempts.flatMap((attempt) => {
        const pattern = patternById.get(attempt.patternId);
        return pattern ? [{ pattern, attempt }] : [];
      });

      const lengthTotals = new Map<number, StatsTotals>();
      const tagTotals = new Map<string, StatsTotals>();
      const missedByPattern = new Map<
        number,
        { pattern: WordPattern; unsolvedCount: number; lastAttemptAtMs: number }
      >();

      for (const { pattern, attempt } of joined) {
        const length = pattern.word.length;
        lengthTotals.set(length, addAttemptTotals(lengthTotals.get(length), attempt));

        if (pattern.tag !== null) {
          tagTotals.set(pattern.tag, addAttemptTotals(tagTotals.get(pattern.tag), attempt));
        }

        const attemptedAtMs = Date.parse(attempt.createdAt);
        const missed = missedByPattern.get(pattern.id);
        if (missed) {
          if (!attempt.solved) missed.unsolvedCount += 1;
          if (attemptedAtMs > missed.lastAttemptAtMs) missed.lastAttemptAtMs = attemptedAtMs;
        } else {
          missedByPattern.set(pattern.id, {
            pattern,
            unsolvedCount: attempt.solved ? 0 : 1,
            lastAttemptAtMs: attemptedAtMs,
          });
        }
      }

      const byLength: LengthStatsGroup[] = [...lengthTotals.entries()]
        .sort(([a], [b]) => a - b)
        .map(([length, totals]) => ({ length, ...toStatsGroup(totals) }));

      const byTag: TagStatsGroup[] = [...tagTotals.entries()]
        .sort(([a], [b]) => compareCodeUnits(a, b))
        .map(([tag, totals]) => ({ tag, ...toStatsGroup(totals) }));

      const mostMissed: MostMissedWord[] = [...missedByPattern.values()]
        .filter((entry) => entry.unsolvedCount > 0)
        .sort((a, b) => {
          if (a.unsolvedCount !== b.unsolvedCount) return b.unsolvedCount - a.unsolvedCount;
          if (a.lastAttemptAtMs !== b.lastAttemptAtMs) {
            return b.lastAttemptAtMs - a.lastAttemptAtMs;
          }
          return a.pattern.id - b.pattern.id;
        })
        .slice(0, 10)
        .map((entry) => ({
          patternId: entry.pattern.id,
          word: entry.pattern.word,
          unsolvedCount: entry.unsolvedCount,
          lastAttemptAt: new Date(entry.lastAttemptAtMs).toISOString(),
        }));

      return {
        byLength,
        byTag,
        mostMissed,
        untaggedWords: patterns.filter((pattern) => pattern.tag === null).length,
      };
    },
  };
}
