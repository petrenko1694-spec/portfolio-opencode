import { describe, expect, it } from 'vitest';
import { formatSeedResult } from './seed.ts';

describe('formatSeedResult', () => {
  it('formats a completed seed with the number of inserted patterns', () => {
    expect(formatSeedResult({ seeded: true, inserted: 16 })).toBe('Starter Pack seeded: 16 patterns.');
  });

  it('formats a skipped seed', () => {
    expect(formatSeedResult({ seeded: false })).toBe('Starter Pack already seeded: skipped.');
  });
});
