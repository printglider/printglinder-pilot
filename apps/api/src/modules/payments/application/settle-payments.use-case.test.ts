import { describe, expect, it } from 'vitest';
import { retryDelayMs } from './settle-payments.use-case.js';

describe('retryDelayMs', () => {
  it('doubles from 5 s and stops at 1 h', () => {
    expect([1, 2, 3, 4].map(retryDelayMs)).toEqual([5_000, 10_000, 20_000, 40_000]);
    expect(retryDelayMs(11)).toBe(60 * 60_000);
    expect(retryDelayMs(50)).toBe(60 * 60_000);
  });

  it('never goes below the first delay', () => {
    expect(retryDelayMs(0)).toBe(5_000);
  });
});
