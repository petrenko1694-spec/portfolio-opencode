import { describe, expect, it } from 'vitest';
import { toStatsGroup } from './stats.ts';

describe('toStatsGroup', () => {
  it('rounds accuracy half-up to three decimals', () => {
    expect(toStatsGroup({ attempts: 16, solved: 1, solvedTimeSumMs: 100 }).accuracy).toBe(0.063);
    expect(toStatsGroup({ attempts: 3, solved: 2, solvedTimeSumMs: 5 }).accuracy).toBe(0.667);
    expect(toStatsGroup({ attempts: 4, solved: 3, solvedTimeSumMs: 9 }).accuracy).toBe(0.75);
    expect(toStatsGroup({ attempts: 3, solved: 0, solvedTimeSumMs: 0 }).accuracy).toBe(0);
  });

  it('rounds the average solve time to the nearest integer half-up', () => {
    expect(toStatsGroup({ attempts: 2, solved: 2, solvedTimeSumMs: 5 }).averageSolveTimeMs).toBe(3);
    expect(toStatsGroup({ attempts: 2, solved: 2, solvedTimeSumMs: 7 }).averageSolveTimeMs).toBe(4);
    expect(toStatsGroup({ attempts: 2, solved: 2, solvedTimeSumMs: 8 }).averageSolveTimeMs).toBe(4);
    expect(toStatsGroup({ attempts: 3, solved: 3, solvedTimeSumMs: 1 }).averageSolveTimeMs).toBe(0);
  });

  it('returns null average when there are no solved attempts, even with a time sum', () => {
    expect(toStatsGroup({ attempts: 2, solved: 0, solvedTimeSumMs: 5000 })).toEqual({
      attempts: 2,
      solved: 0,
      accuracy: 0,
      averageSolveTimeMs: null,
    });
  });

  it('returns a zero average when solved attempts sum to zero', () => {
    expect(toStatsGroup({ attempts: 2, solved: 2, solvedTimeSumMs: 0 })).toEqual({
      attempts: 2,
      solved: 2,
      accuracy: 1,
      averageSolveTimeMs: 0,
    });
  });

  it('throws for a group with no attempts instead of returning a NaN accuracy', () => {
    expect(() => toStatsGroup({ attempts: 0, solved: 0, solvedTimeSumMs: 0 })).toThrow(
      'toStatsGroup requires at least one attempt',
    );
  });
});
