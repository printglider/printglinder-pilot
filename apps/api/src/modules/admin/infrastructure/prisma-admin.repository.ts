import { Injectable } from '@nestjs/common';
import type { TenantTx } from '@selfprint/db';
import { SystemDb, TenantDb } from '../../../infrastructure/database/database.module.js';
import { queueOrderInTx } from '../../agents/infrastructure/prisma-print-job.repository.js';
import type { QueuePlan } from '../../agents/application/print-job.repository.port.js';
import { enqueueSettlement, enqueueSettlementCommand } from '../../payments/infrastructure/settlement-outbox.js';
import type { AdminRole } from '../application/admin-identity.port.js';
import type { AdminOrderDetail, AdminRepository, AdminUser, ResolveResult } from '../application/admin.repository.port.js';

@Injectable()
export class PrismaAdminRepository implements AdminRepository {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly systemDb: SystemDb,
  ) {}

  findUser(authProviderId: string): Promise<AdminUser | null> {
    // SystemDb (D-112): users is a platform table looked up by a unique id before any shop is known.
    return this.systemDb.run((tx) => tx.user.findUnique({ where: { authProviderId }, select: { id: true, email: true } }));
  }

  findMemberships(userId: string): Promise<{ tenantId: string; tenantName: string; role: AdminRole }[]> {
    // SystemDb (D-112): every shop of ONE user, filtered by that user's unique id.
    return this.systemDb.run(async (tx) => {
      const rows = await tx.membership.findMany({
        where: { userId },
        orderBy: { createdAt: 'asc' },
        select: { tenantId: true, role: true, tenant: { select: { name: true } } },
      });
      return rows.map((r) => ({ tenantId: r.tenantId, tenantName: r.tenant.name, role: r.role }));
    });
  }

  findRole(tenantId: string, userId: string): Promise<AdminRole | null> {
    return this.tenantDb.run(tenantId, async (tx) => {
      const m = await tx.membership.findUnique({ where: { tenantId_userId: { tenantId, userId } }, select: { role: true } });
      return m?.role ?? null;
    });
  }

  findOrderDetail(tenantId: string, orderId: string): Promise<AdminOrderDetail | null> {
    return this.tenantDb.run(tenantId, async (tx) => {
      const o = await tx.order.findUnique({
        where: { id: orderId },
        select: {
          id: true,
          shortCode: true,
          status: true,
          totalCents: true,
          impressions: true,
          createdAt: true,
          isTest: true,
          printer: { select: { id: true, name: true } },
          payments: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { id: true, status: true, amountCents: true, authorizedAt: true },
          },
          jobs: {
            orderBy: { attempt: 'asc' },
            select: { attempt: true, state: true, expectedImpressions: true, impressionsCompleted: true, errorCode: true, dispatchedAt: true },
          },
          events: { orderBy: { createdAt: 'asc' }, select: { fromStatus: true, toStatus: true, actor: true, reason: true, createdAt: true } },
        },
      });
      if (!o) return null;
      const p = o.payments[0];
      const settling = p ? (await this.pendingSettlement(tx, p.id)) !== null : false;
      return {
        id: o.id,
        shortCode: o.shortCode,
        status: o.status,
        totalCents: o.totalCents,
        impressions: o.impressions,
        printer: o.printer,
        createdAt: o.createdAt,
        isTest: o.isTest,
        payment: p ? { status: p.status, amountCents: p.amountCents, authorizedAt: p.authorizedAt, settling } : null,
        jobs: o.jobs,
        history: o.events.map((e) => ({ from: e.fromStatus, to: e.toStatus, actor: e.actor, reason: e.reason, at: e.createdAt })),
      };
    });
  }

  settle(input: { tenantId: string; orderId: string; action: 'CAPTURE' | 'VOID'; actor: string }): Promise<ResolveResult> {
    return this.tenantDb.run(input.tenantId, async (tx) => {
      const [order] = await tx.$queryRaw<{ status: string }[]>`SELECT status::text AS status FROM orders WHERE id = ${input.orderId}::uuid FOR UPDATE`;
      if (!order) return { ok: false, reason: 'ORDER_NOT_FOUND' };
      const payment = await tx.payment.findFirst({ where: { orderId: input.orderId, status: 'AUTHORIZED' }, select: { id: true } });

      if (order.status === 'NEEDS_ATTENTION') {
        // The order moves, and the money follows it in the same transaction (D-101). No payment held: only the order.
        const to = input.action === 'CAPTURE' ? 'COMPLETED' : 'CANCELLED';
        await tx.order.update({ where: { id: input.orderId }, data: { status: to, version: { increment: 1 } } });
        await tx.orderEvent.create({
          data: { tenantId: input.tenantId, orderId: input.orderId, fromStatus: 'NEEDS_ATTENTION', toStatus: to, actor: input.actor, reason: `RESOLVED_${input.action}` },
        });
        await enqueueSettlement(tx, input.tenantId, input.orderId, to);
        return { ok: true, orderStatus: to };
      }

      if (order.status === 'PARTIAL') {
        // PARTIAL is final: the order stays, only the money moves. The decision goes to the history anyway.
        if (!payment) return { ok: false, reason: 'NO_AUTHORIZED_PAYMENT' };
        if (await this.pendingSettlement(tx, payment.id)) return { ok: false, reason: 'ALREADY_SETTLING' };
        await enqueueSettlementCommand(tx, input.tenantId, payment.id, input.action);
        await tx.orderEvent.create({
          data: { tenantId: input.tenantId, orderId: input.orderId, fromStatus: 'PARTIAL', toStatus: 'PARTIAL', actor: input.actor, reason: `RESOLVED_${input.action}` },
        });
        return { ok: true, orderStatus: 'PARTIAL' };
      }

      return { ok: false, reason: 'INVALID_ORDER_STATE' };
    });
  }

  reprint(plan: QueuePlan, actor: string): Promise<ResolveResult> {
    return this.tenantDb.run(plan.tenantId, async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM orders WHERE id = ${plan.orderId}::uuid FOR UPDATE`;
      // Printing again without the money held would print for free: the shop must charge another way.
      const held = await tx.payment.findFirst({ where: { orderId: plan.orderId, status: 'AUTHORIZED' }, select: { id: true } });
      if (!held) return { ok: false, reason: 'NO_AUTHORIZED_PAYMENT' };
      if (!(await queueOrderInTx(tx, plan, actor))) return { ok: false, reason: 'ORDER_CHANGED' };
      return { ok: true, orderStatus: 'QUEUED' };
    });
  }

  private pendingSettlement(tx: TenantTx, paymentId: string) {
    return tx.outboxEvent.findFirst({ where: { aggregateType: 'payment', aggregateId: paymentId, publishedAt: null }, select: { id: true } });
  }
}
