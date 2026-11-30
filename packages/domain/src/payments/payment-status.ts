import { DomainError } from '../shared/domain-error.ts';
import { canTransition, isTerminal, type TransitionTable } from '../shared/state-machine.ts';

export const PAYMENT_STATUSES = [
  'PENDING', // payment created, card not yet authorized
  'AUTHORIZED', // funds held on the card, not charged
  'CAPTURED', // funds charged
  'VOIDED', // hold released, customer never charged
  'FAILED', // card declined or provider error before authorization
  'PARTIALLY_REFUNDED',
  'REFUNDED',
] as const;

export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PAYMENT_TRANSITIONS: TransitionTable<PaymentStatus> = {
  PENDING: ['AUTHORIZED', 'FAILED'],
  AUTHORIZED: ['CAPTURED', 'VOIDED'],
  CAPTURED: ['PARTIALLY_REFUNDED', 'REFUNDED'],
  // Self-transition: several partial refunds can happen in a row.
  PARTIALLY_REFUNDED: ['PARTIALLY_REFUNDED', 'REFUNDED'],
  VOIDED: [],
  FAILED: [],
  REFUNDED: [],
};

export function canTransitionPayment(from: PaymentStatus, to: PaymentStatus): boolean {
  return canTransition(PAYMENT_TRANSITIONS, from, to);
}

export function assertPaymentTransition(from: PaymentStatus, to: PaymentStatus): void {
  if (!canTransitionPayment(from, to)) {
    throw new DomainError('INVALID_PAYMENT_TRANSITION', `Payment cannot go from ${from} to ${to}`);
  }
}

export function isPaymentTerminal(status: PaymentStatus): boolean {
  return isTerminal(PAYMENT_TRANSITIONS, status);
}
