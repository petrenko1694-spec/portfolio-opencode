import type { NewWordPattern, Repository, WordPattern } from '../repositories/types.ts';

export interface FakeAttemptReference {
  patternId: number;
}

export interface FakeRepositoryOptions {
  initialPatterns?: readonly WordPattern[];
  initialAttempts?: readonly FakeAttemptReference[];
  // Injectable so tests can control createdAt and therefore the newest-first order.
  clock?: () => Date;
}

function copyPattern(pattern: WordPattern): WordPattern {
  return { ...pattern };
}

function newestFirst(a: WordPattern, b: WordPattern): number {
  const byCreatedAt = Date.parse(b.createdAt) - Date.parse(a.createdAt);
  return byCreatedAt !== 0 ? byCreatedAt : b.id - a.id;
}

// In-memory Repository that mirrors the `word` constraint, ordering and attempt cascade.
export function createFakeRepository(
  options: FakeRepositoryOptions = {},
): Repository & { listAttempts(): Promise<FakeAttemptReference[]> } {
  const clock = options.clock ?? (() => new Date());
  const patterns = (options.initialPatterns ?? []).map(copyPattern);
  const attempts = (options.initialAttempts ?? []).map((attempt) => ({ ...attempt }));
  let nextId = patterns.reduce((max, pattern) => Math.max(max, pattern.id), 0) + 1;

  return {
    async listPatterns() {
      return patterns.map(copyPattern).sort(newestFirst);
    },

    async createPattern(input: NewWordPattern) {
      if (patterns.some((pattern) => pattern.word === input.word)) {
        return null;
      }

      const pattern: WordPattern = {
        id: nextId,
        word: input.word,
        length: input.word.length,
        clueNote: input.clueNote,
        tag: input.tag,
        createdAt: clock().toISOString(),
      };
      nextId += 1;
      patterns.push(pattern);
      return copyPattern(pattern);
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

    async listAttempts() {
      return attempts.map((attempt) => ({ ...attempt }));
    },
  };
}
