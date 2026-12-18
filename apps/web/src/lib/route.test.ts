import { describe, expect, it } from 'vitest';
import { navigation, parseViewHash } from './route.ts';

describe('route helpers', () => {
  it('parses each supported hash and defaults unknown hashes to Solver', () => {
    expect(parseViewHash('#solver')).toBe('solver');
    expect(parseViewHash('#deck')).toBe('deck');
    expect(parseViewHash('#practice')).toBe('practice');
    expect(parseViewHash('#stats')).toBe('stats');
    expect(parseViewHash('#unknown')).toBe('solver');
    expect(parseViewHash('')).toBe('solver');
  });

  it('exposes navigation in the required order', () => {
    expect(navigation.map(({ label }) => label)).toEqual(['Solver', 'Deck', 'Practice', 'Stats']);
  });
});
