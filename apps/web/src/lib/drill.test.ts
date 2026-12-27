import { describe, expect, it } from 'vitest';
import type { DrillMode, WordPattern } from '../api.ts';
import {
  buildDrillSession,
  buildDueQueueSession,
  calculateSolveTimeMs,
  createAnagramPrompt,
  createAttemptInput,
  createMaskPrompt,
  normalizeAnswer,
  type DrillQuestion,
} from './drill.ts';

function pattern(id: number, word: string): WordPattern {
  return {
    id,
    word,
    length: word.length,
    clueNote: null,
    tag: null,
    createdAt: '2026-12-20T00:00:00.000Z',
    boxLevel: 1,
    nextReviewAt: '2026-12-20T00:00:00.000Z',
  };
}

const patterns = [
  pattern(1, 'SLATE'),
  pattern(2, 'CRANE'),
  pattern(3, 'ADOBE'),
  pattern(4, 'PLANT'),
  pattern(5, 'STONE'),
  pattern(6, 'TRAIN'),
];

function expectValidPrompt(question: DrillQuestion) {
  expect(question.prompt).toMatch(/^[A-Z_]+(?: [A-Z_]+)*$/);
  expect(question.prompt.length).toBeLessThanOrEqual(60);
  expect(question.prompt.split(' ')).toHaveLength(question.word.length);
}

describe('buildDrillSession', () => {
  it('returns no session for fewer than five patterns', () => {
    expect(buildDrillSession(patterns.slice(0, 4), () => 0)).toEqual([]);
  });

  it('chooses exactly five distinct patterns from the deck', () => {
    const questions = buildDrillSession(patterns, () => 0);

    expect(questions).toHaveLength(5);
    expect(new Set(questions.map(({ patternId }) => patternId)).size).toBe(5);
    expect(questions.map(({ patternId }) => patternId)).toEqual([1, 2, 3, 4, 5]);
  });

  it('uses the injected RNG to pick a different set of patterns', () => {
    const questions = buildDrillSession(patterns, () => 0.999);

    expect(questions).toHaveLength(5);
    expect(new Set(questions.map(({ patternId }) => patternId)).size).toBe(5);
    expect(questions.map(({ patternId }) => patternId)).not.toEqual([1, 2, 3, 4, 5]);
  });

  it('builds a valid prompt for every question', () => {
    for (const rng of [() => 0, () => 0.4, () => 0.999]) {
      for (const question of buildDrillSession(patterns, rng)) {
        expect(question.word).toBe(question.word.toUpperCase());
        expectValidPrompt(question);
      }
    }
  });

  it('uses Mask mode for every question when the RNG selects it', () => {
    const questions = buildDrillSession(patterns, () => 0);

    expect(questions.map(({ mode }) => mode)).toEqual<DrillMode[]>(['mask', 'mask', 'mask', 'mask', 'mask']);
    for (const question of questions) {
      const positions = question.prompt.split(' ');
      const hiddenCount = positions.filter((position) => position === '_').length;

      expect(hiddenCount).toBe(Math.max(1, Math.floor(question.word.length / 2)));
      expect(positions.some((position) => position !== '_')).toBe(true);
      positions.forEach((position, index) => {
        if (position !== '_') expect(position).toBe(question.word[index]);
      });
    }
  });

  it('uses anagram prompts that contain every letter and differ from the word', () => {
    const questions = buildDrillSession(patterns, () => 0.999);

    expect(questions.map(({ mode }) => mode)).toEqual<DrillMode[]>(['anagram', 'anagram', 'anagram', 'anagram', 'anagram']);
    for (const question of questions) {
      const promptLetters = question.prompt.replace(/ /g, '').split('').sort().join('');
      const wordLetters = [...question.word].sort().join('');

      expect(promptLetters).toBe(wordLetters);
      expect(question.prompt.replace(/ /g, '')).not.toBe(question.word);
    }
  });

  it('falls back to Mask mode when every letter is identical', () => {
    const repeated = [1, 2, 3, 4, 5].map((id) => pattern(id, 'AA'));
    const questions = buildDrillSession(repeated, () => 0.999);

    expect(questions.map(({ mode }) => mode)).toEqual<DrillMode[]>(['mask', 'mask', 'mask', 'mask', 'mask']);
    for (const question of questions) {
      expect(question.prompt).toMatch(/^(A _|_ A)$/);
    }
  });
});

describe('buildDueQueueSession', () => {
  it('uses due words first in API order and fills remaining slots with distinct saved words', () => {
    const due = [pattern(4, 'PLANT'), pattern(2, 'CRANE')];
    const questions = buildDueQueueSession(due, patterns, () => 0);

    expect(questions.map(({ patternId }) => patternId)).toEqual([4, 2, 1, 3, 5]);
    expect(new Set(questions.map(({ patternId }) => patternId)).size).toBe(5);
    for (const question of questions) expectValidPrompt(question);
  });

  it('selects filler words with the injected RNG without duplicating due words', () => {
    const due = [pattern(4, 'PLANT')];
    const questions = buildDueQueueSession(due, patterns, () => 0.999);

    expect(questions.map(({ patternId }) => patternId)).toEqual([4, 6, 1, 2, 3]);
    expect(new Set(questions.map(({ patternId }) => patternId)).size).toBe(5);
  });

  it('uses only the first five due words in order when five or more are due', () => {
    const more = [...patterns, pattern(7, 'GRAPE')];
    const questions = buildDueQueueSession(more, [], () => 0.999);

    expect(questions.map(({ patternId }) => patternId)).toEqual([1, 2, 3, 4, 5]);
    for (const question of questions) expectValidPrompt(question);
  });

  it('returns no session when fewer than five distinct words can be assembled', () => {
    expect(buildDueQueueSession([pattern(4, 'PLANT')], patterns.slice(0, 4), () => 0)).toEqual([]);
    expect(buildDueQueueSession([], patterns.slice(0, 4), () => 0)).toEqual([]);
    expect(buildDueQueueSession([], [], () => 0)).toEqual([]);
  });

  it('ignores duplicate due entries and fills the gap with a saved word', () => {
    const due = [pattern(4, 'PLANT'), pattern(4, 'PLANT')];
    const questions = buildDueQueueSession(due, patterns, () => 0);

    expect(questions.map(({ patternId }) => patternId)).toEqual([4, 1, 2, 3, 5]);
  });

  it('is bounded with a constant RNG and still builds valid prompts', () => {
    const repeated = ['AA', 'BB', 'CC', 'DD', 'EE'].map((word, index) => pattern(index + 1, word));
    let calls = 0;
    const questions = buildDueQueueSession(repeated, [], () => {
      calls += 1;
      return 0.999;
    });

    expect(questions).toHaveLength(5);
    expect(calls).toBeLessThan(100);
    for (const question of questions) {
      expect(question.mode).toBe('mask');
      expect(question.prompt).toMatch(/^([A-E] _|_ [A-E])$/);
    }
  });
});

describe('createMaskPrompt', () => {
  it('hides positions chosen by the injected RNG', () => {
    expect(createMaskPrompt('SLATE', () => 0)).toBe('_ _ A T E');
    expect(createMaskPrompt('SLATE', () => 0.99)).toBe('_ L A T _');
  });

  it('leaves at least one fixed letter for every allowed word length', () => {
    for (let length = 2; length <= 15; length += 1) {
      const word = 'A'.repeat(length);
      const prompt = createMaskPrompt(word, () => 0);
      const positions = prompt.split(' ');

      expect(positions).toHaveLength(length);
      expect(positions.filter((position) => position === '_')).toHaveLength(
        Math.max(1, Math.floor(length / 2)),
      );
      expect(positions.some((position) => position === 'A')).toBe(true);
    }
  });
});

describe('createAnagramPrompt', () => {
  it('returns null when every letter is identical', () => {
    expect(createAnagramPrompt('AA', () => 0)).toBeNull();
    expect(createAnagramPrompt('AAAAA', () => 0.5)).toBeNull();
  });

  it('is bounded and differs from the word when the RNG always produces the identity order', () => {
    expect(createAnagramPrompt('TREE', () => 0.999)).toBe('R T E E');
    expect(createAnagramPrompt('TREE', () => 0.999)?.replace(/ /g, '')).not.toBe('TREE');
  });

  it('keeps duplicate letters in the shuffled prompt', () => {
    const prompt = createAnagramPrompt('TREE', () => 0);

    expect(prompt).not.toBeNull();
    expect(prompt?.replace(/ /g, '').split('').sort().join('')).toBe('EERT');
    expect(prompt?.replace(/ /g, '')).not.toBe('TREE');
  });
});

describe('normalizeAnswer', () => {
  it('removes every whitespace character and uppercases the answer', () => {
    expect(normalizeAnswer('  s l a\tt e\n')).toBe('SLATE');
    expect(normalizeAnswer('A\u00a0B')).toBe('AB');
  });
});

describe('calculateSolveTimeMs', () => {
  it('rounds elapsed milliseconds', () => {
    expect(calculateSolveTimeMs(100, 1100.4)).toBe(1000);
    expect(calculateSolveTimeMs(100, 1100.5)).toBe(1001);
  });

  it('clamps the result to 0–600000', () => {
    expect(calculateSolveTimeMs(1000, 0)).toBe(0);
    expect(calculateSolveTimeMs(0, 600001)).toBe(600000);
    expect(calculateSolveTimeMs(0, 600000)).toBe(600000);
  });
});

describe('createAttemptInput', () => {
  const question = {
    patternId: 4,
    word: 'SLATE',
    mode: 'mask' as const,
    prompt: '_ L A _ E',
  };

  it('freezes the question fields and judges the answer without case or whitespace', () => {
    expect(createAttemptInput(question, 'attempt-1', ' sLaTe ', 1840)).toEqual({
      attemptId: 'attempt-1',
      patternId: 4,
      solved: true,
      solveTimeMs: 1840,
      mode: 'mask',
      prompt: '_ L A _ E',
    });
  });

  it('marks a wrong answer as unsolved', () => {
    expect(createAttemptInput(question, 'attempt-2', 'STALE', 0).solved).toBe(false);
  });
});
