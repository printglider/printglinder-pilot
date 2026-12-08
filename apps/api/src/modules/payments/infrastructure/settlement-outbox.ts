import type { TenantTx } from '@selfprint/db';
import { settlementActionFor, type OrderStatus } from '@selfprint/domain';

export const SETTLEMENT_TYPES = { CAPTURE: 'payment.capture', VOID: 'payment.void' } as const;

/**
 * Call it in the SAME transaction that moves an order (D-101): if the new state settles the money
 * (settlementActionFor: COMPLETED -> capture; CANCELLED/EXPIRED/REJECTED -> void), the command goes to the outbox
 * with the change, so it can never be lost or happen without the change. PARTIAL and NEEDS_ATTENTION are decided
 * by a person at the shop (MANUAL_REVIEW): nothing is written, the payment stays AUTHORIZED.
 *
 * Used by the job events of the connector (agents) and, from block 6, by the admin when it resolves an order.
 */
export async function enqueueSettlement(tx: TenantTx, tenantId: string, orderId: string, orderStatus: OrderStatus): Promise<void> {
  const payments = await tx.payment.findMany({ where: { orderId, status: 'AUTHORIZED' }, select: { id: true } });
  for (const p of payments) {
    const action = settlementActionFor(orderStatus, 'AUTHORIZED');
    if (action === 'CAPTURE' || action === 'VOID') await enqueueSettlementCommand(tx, tenantId, p.id, action);
  }
}

/** One pending command per payment: a second order change does not queue a second capture. */
export async function enqueueSettlementCommand(tx: TenantTx, tenantId: string, paymentId: string, action: 'CAPTURE' | 'VOID'): Promise<void> {
  const pending = await tx.outboxEvent.findFirst({
    where: { aggregateType: 'payment', aggregateId: paymentId, publishedAt: null },
    select: { id: true },
  });
  if (pending) return;
  await tx.outboxEvent.create({
    data: {
      tenantId,
      aggregateType: 'payment',
      aggregateId: paymentId,
      type: SETTLEMENT_TYPES[action],
      payload: { paymentId },
    },
  });
}
