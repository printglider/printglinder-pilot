import { canTransitionOrder, type OrderStatus } from './order-status.ts';

/**
 * What the Edge Connector reported about a print job, reduced to what the order cares about.
 * Mirrors the job.* messages of @selfprint/edge-protocol without depending on it.
 */
export type JobEvent =
  | { readonly kind: 'ACCEPTED' }
  | { readonly kind: 'PROGRESS' }
  | { readonly kind: 'COMPLETED'; readonly impressionsCompleted: number | null }
  | { readonly kind: 'REJECTED' } // guaranteed not printed
  | { readonly kind: 'FAILED' }; // after submission: not printed, partial or unknown

export type JobEventDecision =
  | { readonly action: 'TRANSITION'; readonly to: OrderStatus }
  /** Duplicate or late event that changes nothing (delivery is at-least-once). */
  | { readonly action: 'IGNORE' }
  /** The event contradicts the order state (e.g. printed after being cancelled). Alert a human. */
  | { readonly action: 'CONFLICT'; readonly target: OrderStatus };

function targetFor(event: JobEvent, expectedImpressions: number): OrderStatus | null {
  switch (event.kind) {
    case 'ACCEPTED':
      return null;
    case 'PROGRESS':
      return 'PRINTING';
    case 'COMPLETED':
      // Null counter = printer does not report it; the printer said "completed", trust it.
      return event.impressionsCompleted === null || event.impressionsCompleted >= expectedImpressions
        ? 'COMPLETED'
        : 'PARTIAL';
    case 'REJECTED':
    case 'FAILED':
      return 'NEEDS_ATTENTION';
  }
}

export function decideJobEvent(current: OrderStatus, event: JobEvent, expectedImpressions: number): JobEventDecision {
  const target = targetFor(event, expectedImpressions);
  if (target === null || target === current) return { action: 'IGNORE' };
  if (canTransitionOrder(current, target)) return { action: 'TRANSITION', to: target };
  // A progress event arriving after the final result is just out of order.
  if (event.kind === 'PROGRESS' && (current === 'COMPLETED' || current === 'PARTIAL' || current === 'NEEDS_ATTENTION')) {
    return { action: 'IGNORE' };
  }
  return { action: 'CONFLICT', target };
}
