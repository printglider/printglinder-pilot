import { describe, expect, it } from 'vitest';
import { DEFAULT_PRINT_LIMITS } from './print-options.ts';
import { withinBounds } from './setting-bounds.ts';

describe('shop setting bounds', () => {
  it('accepts integers inside the bounds, edges included', () => {
    expect(withinBounds('perImpressionCents', 1)).toBe(true);
    expect(withinBounds('perImpressionCents', 1000)).toBe(true);
    expect(withinBounds('minimumOrderCents', 0)).toBe(true);
  });

  it('refuses free printing, typos and fractions of a cent', () => {
    expect(withinBounds('perImpressionCents', 0)).toBe(false);
    expect(withinBounds('perImpressionCents', 1500)).toBe(false);
    expect(withinBounds('perImpressionCents', 15.5)).toBe(false);
    expect(withinBounds('maxCopies', 101)).toBe(false);
  });

  it('a new printer starts with valid limits', () => {
    expect(withinBounds('maxPages', DEFAULT_PRINT_LIMITS.maxPages)).toBe(true);
    expect(withinBounds('maxCopies', DEFAULT_PRINT_LIMITS.maxCopies)).toBe(true);
  });
});
