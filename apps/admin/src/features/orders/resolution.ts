import type { AdminOrderResponse, ResolutionAction } from '@selfprint/api-contract';
import type { ApiErrorCode } from '@/lib/api/client';
import { commonErrorMessage, ERROR_TEXT, type ErrorText } from '@/lib/api/error-messages';

/**
 * Which decisions the screen offers for an order (D-113). The API decides for real; this only avoids buttons that
 * would answer 409:
 *
 * | Order           | money on hold           | CAPTURE | VOID | REPRINT |
 * |-----------------|-------------------------|---------|------|---------|
 * | NEEDS_ATTENTION | yes                     | yes     | yes  | yes     |
 * | NEEDS_ATTENTION | no                      | yes     | yes  | no (NO_AUTHORIZED_PAYMENT) |
 * | PARTIAL         | yes, nothing on its way | yes     | yes  | no (final state) |
 * | PARTIAL         | no, or already settling | no      | no   | no      |
 * | anything else   |                         | no      | no   | no      |
 */
export function availableResolutions(order: AdminOrderResponse): ResolutionAction[] {
  const held = order.payment?.status === 'AUTHORIZED';
  if (order.status === 'NEEDS_ATTENTION') return held ? ['CAPTURE', 'VOID', 'REPRINT'] : ['CAPTURE', 'VOID'];
  if (order.status === 'PARTIAL' && held && !order.payment?.settling) return ['CAPTURE', 'VOID'];
  return [];
}

/** The money is still on the customer's card: the decision moves it. */
export function moneyHeld(order: AdminOrderResponse): boolean {
  return order.payment?.status === 'AUTHORIZED';
}

/** After these, the order the screen shows is out of date: reload it. */
export function staleOrderAfter(code: string): boolean {
  return ['INVALID_ORDER_STATE', 'NO_AUTHORIZED_PAYMENT', 'ALREADY_SETTLING', 'ORDER_CHANGED'].includes(code);
}

export function resolveOrderError(code: ApiErrorCode<'resolveOrder'>): ErrorText {
  switch (code) {
    case 'ORDER_NOT_FOUND':
      return ERROR_TEXT.orderNotFound;
    case 'INVALID_ORDER_STATE':
      return ERROR_TEXT.orderInvalidState;
    case 'NO_AUTHORIZED_PAYMENT':
      return ERROR_TEXT.orderNoMoneyHeld;
    case 'ALREADY_SETTLING':
      return ERROR_TEXT.orderAlreadySettling;
    case 'ORDER_CHANGED':
      return ERROR_TEXT.orderChanged;
    case 'PRINTER_NOT_ACCEPTING_ORDERS':
      return ERROR_TEXT.printerNotAcceptingOrders;
    default:
      return commonErrorMessage(code);
  }
}

export function getOrderError(code: ApiErrorCode<'getAdminOrder'>): ErrorText {
  switch (code) {
    case 'ORDER_NOT_FOUND':
    case 'VALIDATION_FAILED': // a malformed id in the address bar: there is no such order
      return ERROR_TEXT.orderNotFound;
    default:
      return commonErrorMessage(code);
  }
}

/** Who changed the order, as the history says it (`user:<id>`, `agent:<id>`, `customer-payment`…). */
export function actorLabel(actor: string, myUserId: string): string {
  if (actor === `user:${myUserId}`) return 'You';
  if (actor.startsWith('user:')) return 'Shop staff';
  if (actor.startsWith('agent:')) return 'Connector';
  if (actor.startsWith('customer')) return 'Customer';
  return 'Self Print';
}
