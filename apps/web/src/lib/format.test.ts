import { describe, expect, it } from 'vitest';
import { formatPercent, formatSeconds, wholePercent } from './format.ts';

describe('stats formatting', () => {
  it('formats accuracy as a whole percentage', () => {
    expect(formatPercent(0.75)).toBe('75%');
    expect(formatPercent(1)).toBe('100%');
    expect(formatPercent(0)).toBe('0%');
  });

  it('rounds half-percent boundaries up despite floating-point representation', () => {
    expect(formatPercent(0.145)).toBe('15%');
    expect(formatPercent(0.285)).toBe('29%');
    expect(formatPercent(0.565)).toBe('57%');
    expect(formatPercent(0.575)).toBe('58%');
    expect(wholePercent(0.145)).toBe(15);
    expect(wholePercent(0.575)).toBe(58);
  });

  it('formats solve time as seconds with one decimal and shows a dash for null', () => {
    expect(formatSeconds(2400)).toBe('2.4 s');
    expect(formatSeconds(0)).toBe('0.0 s');
    expect(formatSeconds(null)).toBe('—');
  });
});
