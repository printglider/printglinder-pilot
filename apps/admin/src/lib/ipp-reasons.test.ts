import { describe, expect, it } from 'vitest';
import { ippReasonText, printerSays } from './ipp-reasons';

describe('ippReasonText', () => {
  it('says the common reasons in plain words, with or without a severity suffix', () => {
    expect(ippReasonText('media-empty')).toBe('out of paper');
    expect(ippReasonText('media-low-warning')).toBe('paper is low');
    expect(ippReasonText('toner-low-report')).toBe('toner is low');
    expect(ippReasonText('media-jam-error')).toBe('paper jam');
  });

  it('shows any other reason as it comes, also one named like an Object property', () => {
    expect(ippReasonText('spool-area-full')).toBe('spool-area-full');
    expect(ippReasonText('constructor')).toBe('constructor');
  });
});

describe('printerSays', () => {
  it('joins the reasons in one sentence', () => {
    expect(printerSays(['media-empty'])).toBe('The printer says: out of paper.');
    expect(printerSays(['media-empty', 'toner-low'])).toBe('The printer says: out of paper and toner is low.');
  });
});
