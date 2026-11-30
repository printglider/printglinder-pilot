import { DomainError } from '../shared/domain-error.ts';
import { canTransition, isTerminal, type TransitionTable } from '../shared/state-machine.ts';

export const ORDER_STATUSES = [
  'DRAFT', // order created from the QR scan, no file yet
  'PROCESSING', // file uploaded, doc-worker scanning and sanitizing it
  'READY', // file is clean; customer is choosing options
  'REJECTED', // file failed validation (malware, corrupt, too large...)
  'QUOTED', // price computed for the chosen options; waiting for payment
  'EXPIRED', // quote not paid in time
  'QUEUED', // payment authorized; job waiting for its printer
  'PRINTING', // edge connector accepted the job
  'COMPLETED', // printer reported every page printed
  'PARTIAL', // printer reported fewer pages than expected
  'NEEDS_ATTENTION', // outcome unknown or printer error: a human at the shop must decide
  'CANCELLED',
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_TRANSITIONS: TransitionTable<OrderStatus> = {
  DRAFT: ['PROCESSING', 'CANCELLED'],
  PROCESSING: ['READY', 'REJECTED'],
  READY: ['QUOTED', 'CANCELLED'],
  // QUOTED -> QUOTED: the customer changed options and got a new price (re-quote, D-060).
  // Back to READY when the quote must be discarded without a new one.
  QUOTED: ['QUEUED', 'QUOTED', 'READY', 'EXPIRED', 'CANCELLED'],
  // COMPLETED/PARTIAL directly: a fast printer can finish a short job before the agent sees it "processing".
  QUEUED: ['PRINTING', 'COMPLETED', 'PARTIAL', 'NEEDS_ATTENTION', 'CANCELLED'],
  PRINTING: ['COMPLETED', 'PARTIAL', 'NEEDS_ATTENTION'],
  // Only a person resolves it. QUEUED here means "staff chose to reprint"; never automatic.
  NEEDS_ATTENTION: ['QUEUED', 'COMPLETED', 'PARTIAL', 'CANCELLED'],
  REJECTED: [],
  EXPIRED: [],
  COMPLETED: [],
  PARTIAL: [],
  CANCELLED: [],
};

export function canTransitionOrder(from: OrderStatus, to: OrderStatus): boolean {
  return canTransition(ORDER_TRANSITIONS, from, to);
}

export function assertOrderTransition(from: OrderStatus, to: OrderStatus): void {
  if (!canTransitionOrder(from, to)) {
    throw new DomainError('INVALID_ORDER_TRANSITION', `Order cannot go from ${from} to ${to}`);
  }
}

export function isOrderTerminal(status: OrderStatus): boolean {
  return isTerminal(ORDER_TRANSITIONS, status);
}
