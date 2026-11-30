import type { OrderStatus } from '../orders/order-status.ts';
import type { PaymentStatus } from './payment-status.ts';

/**
 * What must happen to the money when an order reaches a given state.
 * The two state machines stay separate; this is the single place that links them.
 */
export type SettlementAction =
  | 'NONE' // nothing to do with the money (yet)
  | 'CAPTURE' // charge the authorized amount
  | 'VOID' // release the hold, customer pays nothing
  | 'MANUAL_REVIEW'; // a person at the shop decides (capture, void or partial)

export function settlementActionFor(order: OrderStatus, payment: PaymentStatus): SettlementAction {
  // Money only moves from an authorization. Any other payment state needs no action here.
  if (payment !== 'AUTHORIZED') return 'NONE';

  switch (order) {
    case 'COMPLETED':
      return 'CAPTURE';
    case 'CANCELLED':
    case 'EXPIRED':
    case 'REJECTED':
      return 'VOID';
    case 'PARTIAL':
    case 'NEEDS_ATTENTION':
      return 'MANUAL_REVIEW';
    default:
      return 'NONE';
  }
}
