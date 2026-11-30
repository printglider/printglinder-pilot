import { describe, expect, it } from 'vitest';
import { assertOrderTransition, canTransitionOrder, isOrderTerminal, ORDER_STATUSES } from './order-status.ts';

describe('order lifecycle', () => {
  it('allows the happy path', () => {
    const path = ['DRAFT', 'PROCESSING', 'READY', 'QUOTED', 'QUEUED', 'PRINTING', 'COMPLETED'] as const;
    for (let i = 1; i < path.length; i++) {
      expect(() => assertOrderTransition(path[i - 1]!, path[i]!)).not.toThrow();
    }
  });

  it('never prints without going through payment (QUOTED -> QUEUED)', () => {
    expect(canTransitionOrder('READY', 'QUEUED')).toBe(false);
    expect(canTransitionOrder('READY', 'PRINTING')).toBe(false);
  });

  it('never retries automatically from PRINTING', () => {
    expect(canTransitionOrder('PRINTING', 'QUEUED')).toBe(false);
    expect(canTransitionOrder('NEEDS_ATTENTION', 'QUEUED')).toBe(true); // staff decision only
  });

  it('allows re-quoting, but never quoting before the file is ready', () => {
    expect(canTransitionOrder('QUOTED', 'QUOTED')).toBe(true);
    expect(canTransitionOrder('PROCESSING', 'QUOTED')).toBe(false);
    expect(canTransitionOrder('DRAFT', 'QUOTED')).toBe(false);
  });

  it('cannot cancel once the printer took the job', () => {
    expect(canTransitionOrder('PRINTING', 'CANCELLED')).toBe(false);
  });

  it('terminal states have no exits', () => {
    const terminals = ORDER_STATUSES.filter(isOrderTerminal);
    expect(terminals.sort()).toEqual(['CANCELLED', 'COMPLETED', 'EXPIRED', 'PARTIAL', 'REJECTED']);
  });

  it('throws a coded error on an invalid move', () => {
    expect(() => assertOrderTransition('COMPLETED', 'PRINTING')).toThrow(
      expect.objectContaining({ code: 'INVALID_ORDER_TRANSITION' }),
    );
  });
});
