import { describe, expect, it } from 'vitest';
import { canTransitionPayment } from './payment-status.ts';
import { settlementActionFor } from './settlement-policy.ts';

describe('payment lifecycle', () => {
  it('can only capture or void an authorization', () => {
    expect(canTransitionPayment('PENDING', 'CAPTURED')).toBe(false);
    expect(canTransitionPayment('AUTHORIZED', 'CAPTURED')).toBe(true);
    expect(canTransitionPayment('AUTHORIZED', 'VOIDED')).toBe(true);
  });

  it('refunds only after capture, and allows several partial refunds', () => {
    expect(canTransitionPayment('AUTHORIZED', 'REFUNDED')).toBe(false);
    expect(canTransitionPayment('PARTIALLY_REFUNDED', 'PARTIALLY_REFUNDED')).toBe(true);
  });
});

describe('settlement policy', () => {
  it('captures only after a complete print', () => {
    expect(settlementActionFor('COMPLETED', 'AUTHORIZED')).toBe('CAPTURE');
    expect(settlementActionFor('PRINTING', 'AUTHORIZED')).toBe('NONE');
  });

  it('releases the hold when the order dies before printing', () => {
    for (const status of ['CANCELLED', 'EXPIRED', 'REJECTED'] as const) {
      expect(settlementActionFor(status, 'AUTHORIZED')).toBe('VOID');
    }
  });

  it('sends doubtful outcomes to a person', () => {
    expect(settlementActionFor('PARTIAL', 'AUTHORIZED')).toBe('MANUAL_REVIEW');
    expect(settlementActionFor('NEEDS_ATTENTION', 'AUTHORIZED')).toBe('MANUAL_REVIEW');
  });

  it('does nothing when there is no authorization to act on', () => {
    expect(settlementActionFor('COMPLETED', 'CAPTURED')).toBe('NONE');
    expect(settlementActionFor('CANCELLED', 'FAILED')).toBe('NONE');
  });
});
