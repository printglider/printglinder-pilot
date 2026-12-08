import { Injectable } from '@nestjs/common';
import { Prisma } from '@selfprint/db';
import type { OrderStatus } from '@selfprint/domain';
import { SystemDb, TenantDb } from '../../../infrastructure/database/database.module.js';
import { enqueueSettlement } from '../../payments/infrastructure/settlement-outbox.js';
import {
  ABANDONED_OUTCOME,
  type AbandonableStatus,
  type AbandonedOrderCandidate,
  type AbandonedOrderRepository,
} from '../application/expire-abandoned-orders.use-case.js';

const ABANDONABLE = Object.keys(ABANDONED_OUTCOME) as AbandonableStatus[];

@Injectable()
export class PrismaAbandonedOrders implements AbandonedOrderRepository {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly systemDb: SystemDb,
  ) {}

  findAbandoned(input: { before: Date; limit: number }): Promise<AbandonedOrderCandidate[]> {
    // SystemDb (D-106): the sweep serves every shop. Read-only, filtered by state and age; each order is then
    // closed in its own tenant's scope, where everything is checked again.
    return this.systemDb.run(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string; tenant_id: string; status: AbandonableStatus }[]>`
        SELECT o.id, o.tenant_id, o.status::text AS status FROM orders o
        WHERE o.status::text IN (${Prisma.join(ABANDONABLE)})
          AND o.updated_at < ${input.before}
          AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.order_id = o.id AND p.status = 'PENDING')
        ORDER BY o.updated_at
        LIMIT ${input.limit}`;
      return rows.map((r) => ({ tenantId: r.tenant_id, orderId: r.id, status: r.status }));
    });
  }

  close(input: { tenantId: string; orderId: string; from: AbandonableStatus; to: OrderStatus; before: Date; actor: string }): Promise<boolean> {
    return this.tenantDb.run(input.tenantId, async (tx) => {
      // Same lock as paying (D-100): a payment cannot start while we close the order, nor the other way round.
      const [locked] = await tx.$queryRaw<{ status: string; updated_at: Date }[]>`
        SELECT status::text AS status, updated_at FROM orders WHERE id = ${input.orderId}::uuid FOR UPDATE`;
      if (!locked || locked.status !== input.from || locked.updated_at >= input.before) return false;
      const inFlight = await tx.payment.count({ where: { orderId: input.orderId, status: 'PENDING' } });
      if (inFlight > 0) return false;

      await tx.order.update({ where: { id: input.orderId }, data: { status: input.to, version: { increment: 1 } } });
      await tx.orderEvent.create({
        data: { tenantId: input.tenantId, orderId: input.orderId, fromStatus: input.from, toStatus: input.to, actor: input.actor, reason: 'ABANDONED' },
      });
      // An authorization left over (paid while the order changed, D-102) is released with the order.
      await enqueueSettlement(tx, input.tenantId, input.orderId, input.to);
      return true;
    });
  }
}
