import { describe, expect, it } from 'vitest';
import { decideJobEvent } from './job-outcome.ts';

describe('job event -> order status', () => {
  it('moves to PRINTING on first progress and ignores repeats', () => {
    expect(decideJobEvent('QUEUED', { kind: 'PROGRESS' }, 4)).toEqual({ action: 'TRANSITION', to: 'PRINTING' });
    expect(decideJobEvent('PRINTING', { kind: 'PROGRESS' }, 4)).toEqual({ action: 'IGNORE' });
  });

  it('completes when the counter matches or is unknown', () => {
    expect(decideJobEvent('PRINTING', { kind: 'COMPLETED', impressionsCompleted: 4 }, 4)).toEqual({ action: 'TRANSITION', to: 'COMPLETED' });
    expect(decideJobEvent('PRINTING', { kind: 'COMPLETED', impressionsCompleted: null }, 4)).toEqual({ action: 'TRANSITION', to: 'COMPLETED' });
  });

  it('marks PARTIAL when fewer impressions came out', () => {
    expect(decideJobEvent('PRINTING', { kind: 'COMPLETED', impressionsCompleted: 3 }, 4)).toEqual({ action: 'TRANSITION', to: 'PARTIAL' });
  });

  it('can complete straight from QUEUED when the printer was faster than the agent', () => {
    expect(decideJobEvent('QUEUED', { kind: 'COMPLETED', impressionsCompleted: 4 }, 4)).toEqual({ action: 'TRANSITION', to: 'COMPLETED' });
  });

  it('sends failures and rejections to a person', () => {
    expect(decideJobEvent('QUEUED', { kind: 'REJECTED' }, 4)).toEqual({ action: 'TRANSITION', to: 'NEEDS_ATTENTION' });
    expect(decideJobEvent('PRINTING', { kind: 'FAILED' }, 4)).toEqual({ action: 'TRANSITION', to: 'NEEDS_ATTENTION' });
  });

  it('resolves NEEDS_ATTENTION when the agent reports late that it did print', () => {
    expect(decideJobEvent('NEEDS_ATTENTION', { kind: 'COMPLETED', impressionsCompleted: 4 }, 4)).toEqual({ action: 'TRANSITION', to: 'COMPLETED' });
  });

  it('ignores progress that arrives after the final result', () => {
    expect(decideJobEvent('COMPLETED', { kind: 'PROGRESS' }, 4)).toEqual({ action: 'IGNORE' });
  });

  it('flags printing after cancellation as a conflict', () => {
    expect(decideJobEvent('CANCELLED', { kind: 'COMPLETED', impressionsCompleted: 4 }, 4)).toEqual({ action: 'CONFLICT', target: 'COMPLETED' });
  });
});
