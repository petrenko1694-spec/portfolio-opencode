import { Router } from 'express';
import { AppError } from '../errors.ts';
import { validateSearchQuery, type SearchQuery } from '../validation.ts';

const MAX_RESULTS = 200;

export interface SearchResponse {
  words: string[];
  truncated: boolean;
}

// A mask matches words of exactly its length: `_` is a wildcard, other positions are fixed.
export function matchesMask(word: string, mask: string): boolean {
  if (word.length !== mask.length) return false;

  for (let index = 0; index < mask.length; index += 1) {
    const position = mask[index];
    if (position !== '_' && position !== word[index]) return false;
  }

  return true;
}

// A letter pool matches words formed from a subset of the letters: each pool letter can be
// used no more often than it appears, and not every pool letter has to be used.
export function matchesLetterPool(word: string, letters: string): boolean {
  const available = new Map<string, number>();
  for (const letter of letters) {
    available.set(letter, (available.get(letter) ?? 0) + 1);
  }

  for (const letter of word) {
    const remaining = available.get(letter) ?? 0;
    if (remaining === 0) return false;
    available.set(letter, remaining - 1);
  }

  return true;
}

// Length ascending, then A–Z. Plain comparison keeps the order independent of the locale.
function byLengthThenAlphabetical(a: string, b: string): number {
  if (a.length !== b.length) return a.length - b.length;
  return a < b ? -1 : a > b ? 1 : 0;
}

// Pure search: both non-empty constraints apply, results are ordered and capped at 200.
export function findDictionaryWords(
  dictionaryWords: readonly string[],
  query: SearchQuery,
): SearchResponse {
  const matches = dictionaryWords
    .filter((word) => {
      if (query.mask !== '' && !matchesMask(word, query.mask)) return false;
      if (query.letters !== '' && !matchesLetterPool(word, query.letters)) return false;
      return true;
    })
    .sort(byLengthThenAlphabetical);

  return {
    words: matches.slice(0, MAX_RESULTS),
    truncated: matches.length > MAX_RESULTS,
  };
}

export function createSearchRouter(dictionaryWords: readonly string[]): Router {
  const router = Router();

  router.get('/search', (request, response) => {
    const query = validateSearchQuery(request.query);
    if (!query.ok) {
      throw new AppError(400, query.code, query.message);
    }

    response.json(findDictionaryWords(dictionaryWords, query.value));
  });

  return router;
}
