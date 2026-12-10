import { describe, expect, it } from 'vitest';
import { gaugeSegments } from './gauge';

describe('gaugeSegments', () => {
  it('draws one segment per item and fills the ready ones', () => {
    expect(gaugeSegments(2, 4)).toEqual({ segments: 4, filled: 2 });
    expect(gaugeSegments(0, 3)).toEqual({ segments: 3, filled: 0 });
  });

  it('caps the segments and fills a share of them beyond twelve', () => {
    expect(gaugeSegments(15, 30)).toEqual({ segments: 12, filled: 6 });
  });

  it('shows one empty segment when there is nothing, and never overfills', () => {
    expect(gaugeSegments(0, 0)).toEqual({ segments: 1, filled: 0 });
    expect(gaugeSegments(9, 4)).toEqual({ segments: 4, filled: 4 });
  });
});
