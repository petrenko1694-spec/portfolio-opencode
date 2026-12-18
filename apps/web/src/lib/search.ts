import type { SearchQuery } from '../api.ts';

export type SearchValidation =
  | { valid: true; query: SearchQuery }
  | { valid: false; message: string };

export const EMPTY_SEARCH_MESSAGE = 'Enter a mask, a letter pool, or both.';
export const INVALID_CHARACTERS_MESSAGE = 'Search failed: invalid characters.';
export const SEARCH_TOO_LONG_MESSAGE = 'Search failed: use at most 15 letters or positions.';

export function validateSearch(mask: string, letters: string): SearchValidation {
  const normalizedMask = mask.replace(/\s/g, '');
  const normalizedLetters = letters.replace(/\s/g, '');

  if (!/^[A-Za-z_]*$/.test(normalizedMask) || !/^[A-Za-z]*$/.test(normalizedLetters)) {
    return { valid: false, message: INVALID_CHARACTERS_MESSAGE };
  }

  if (normalizedMask.length > 15 || normalizedLetters.length > 15) {
    return { valid: false, message: SEARCH_TOO_LONG_MESSAGE };
  }

  const query = {
    mask: normalizedMask.toUpperCase(),
    letters: normalizedLetters.toUpperCase(),
  };

  if (!query.mask && !query.letters) {
    return { valid: false, message: EMPTY_SEARCH_MESSAGE };
  }

  return { valid: true, query };
}
