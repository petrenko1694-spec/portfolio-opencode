import { describe, expect, it } from 'vitest';
import { validateSearch } from './search.ts';

describe('validateSearch', () => {
  it('removes all whitespace and normalizes valid input to uppercase', () => {
    expect(validateSearch(' _ a\t_ ', 'a e\np')).toEqual({
      valid: true,
      query: { mask: '_A_', letters: 'AEP' },
    });
  });

  it('accepts a one-character Mask or Letter Pool', () => {
    expect(validateSearch('_', '')).toEqual({ valid: true, query: { mask: '_', letters: '' } });
    expect(validateSearch('', 'a')).toEqual({ valid: true, query: { mask: '', letters: 'A' } });
  });

  it('requires at least one non-whitespace constraint', () => {
    expect(validateSearch(' \t ', '\n')).toEqual({
      valid: false,
      message: 'Enter a mask, a letter pool, or both.',
    });
  });

  it('checks invalid characters before the length limit', () => {
    expect(validateSearch(`${'A'.repeat(16)}!`, '')).toEqual({
      valid: false,
      message: 'Search failed: invalid characters.',
    });
    expect(validateSearch('A'.repeat(16), '')).toEqual({
      valid: false,
      message: 'Search failed: use at most 15 letters or positions.',
    });
  });

  it('rejects non-ASCII letters before case normalization', () => {
    expect(validateSearch('', 'ß')).toEqual({
      valid: false,
      message: 'Search failed: invalid characters.',
    });
  });
});
