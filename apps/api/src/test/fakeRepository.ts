import type { NewWordPattern, Repository, WordPattern } from '../repositories/types.ts';

export interface FakeRepositoryOptions {
  initialPatterns?: readonly WordPattern[];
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

// In-memory Repository that mirrors the unique `word` constraint of the real table.
export function createFakeRepository(options: FakeRepositoryOptions = {}): Repository {
  const clock = options.clock ?? (() => new Date());
  const patterns = (options.initialPatterns ?? []).map(copyPattern);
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
  };
}
