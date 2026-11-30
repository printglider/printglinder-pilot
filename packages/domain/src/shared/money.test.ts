import { describe, expect, it } from 'vitest';
import { bps, cents, formatUsd, percentOf } from './money.ts';

describe('money', () => {
  it('rejects fractional, negative and unsafe amounts', () => {
    expect(() => cents(1.5)).toThrow(/non-negative integer/);
    expect(() => cents(-1)).toThrow();
    expect(() => cents(Number.MAX_SAFE_INTEGER + 1)).toThrow();
  });

  it('rejects basis points outside 0..10000', () => {
    expect(() => bps(10_001)).toThrow();
    expect(() => bps(2.5)).toThrow();
  });

  it('rounds percentages half up to the cent', () => {
    expect(percentOf(cents(1_005), bps(250))).toBe(25); // 25.125
    expect(percentOf(cents(1_020), bps(250))).toBe(26); // 25.5
    expect(percentOf(cents(0), bps(250))).toBe(0);
  });

  it('formats as US dollars', () => {
    expect(formatUsd(cents(123_456))).toBe('$1,234.56');
    expect(formatUsd(cents(5))).toBe('$0.05');
  });
});
