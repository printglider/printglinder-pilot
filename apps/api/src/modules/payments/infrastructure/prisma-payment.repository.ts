import { Injectable } from '@nestjs/common';
import { Prisma } from '@selfprint/db';
import { SystemDb, TenantDb } from '../../../infrastructure/database/database.module.js';
import { queueOrderInTx } from '../../agents/infrastructure/prisma-print-job.repository.js';
import type { QueuePlan } from '../../agents/application/print-job.repository.port.js';
import type { PaymentProviderName, PaymentWebhookEvent } from '../application/payment-gateway.port.js';
import type {
  AuthorizeAndQueueResult,
  PayContext,
  PaymentRecord,
  PaymentRepository,
  SettlementCommand,
  StalePendingPayment,
  StartPaymentResult,
} from '../application/payment.repository.port.js';
import { enqueueSettlementCommand, SETTLEMENT_TYPES } from './settlement-outbox.js';

const RECORD = {
  id: true,
  orderId: true,
  status: true,
  providerPaymentId: true,
  failureCode: true,
  amountCents: true,
  platformFeeCents: true,
} as const;

/** A payment in any of these states holds or took the customer's money: no second attempt may start. */
const ACTIVE = ['PENDING', 'AUTHORIZED', 'CAPTURED', 'PARTIALLY_REFUNDED', 'REFUNDED'] as const;

@Injectable()
export class PrismaPaymentRepository implements PaymentRepository {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly systemDb: SystemDb,
  ) {}

  loadPayContext(tenantId: string, orderId: string, requestKey: string): Promise<PayContext> {
    return this.tenantDb.run(tenantId, async (tx) => {
      const order = await tx.order.findUnique({
        where: { id: orderId },
        select: {
          status: true,
          shortCode: true,
          totalCents: true,
          platformFeeCents: true,
          tenant: { select: { providerMerchantId: true } },
        },
      });
      if (!order) return { order: null, existing: null };
      const existing = await tx.payment.findUnique({ where: { orderId_requestKey: { orderId, requestKey } }, select: RECORD });
      return {
        order: {
          status: order.status,
          shortCode: order.shortCode,
          totalCents: order.totalCents,
          platformFeeCents: order.platformFeeCents,
          merchantId: order.tenant.providerMerchantId,
        },
        existing,
      };
    });
  }

  start(input: {
    tenantId: string;
    orderId: string;
    requestKey: string;
    provider: PaymentProviderName;
    amountCents: number;
    platformFeeCents: number;
  }): Promise<StartPaymentResult> {
    return this.tenantDb.run(input.tenantId, async (tx) => {
      // Row lock on the order until commit: a second request for the same order waits here, then sees this payment.
      const locked = await tx.$queryRaw<{ status: string }[]>`SELECT status FROM orders WHERE id = ${input.orderId}::uuid FOR UPDATE`;
      const same = await tx.payment.findUnique({
        where: { orderId_requestKey: { orderId: input.orderId, requestKey: input.requestKey } },
        select: RECORD,
      });
      if (same) return { ok: true, payment: same };
      if (locked[0]?.status !== 'QUOTED') return { ok: false, reason: 'INVALID_ORDER_STATE' };
      const active = await tx.payment.findFirst({ where: { orderId: input.orderId, status: { in: [...ACTIVE] } }, select: { id: true } });
      if (active) return { ok: false, reason: 'PAYMENT_IN_PROGRESS' };
      const payment = await tx.payment.create({
        data: {
          tenantId: input.tenantId,
          orderId: input.orderId,
          requestKey: input.requestKey,
          provider: input.provider,
          amountCents: input.amountCents,
          platformFeeCents: input.platformFeeCents,
        },
        select: RECORD,
      });
      return { ok: true, payment };
    });
  }

  async markFailed(tenantId: string, paymentId: string, failureCode: string): Promise<void> {
    await this.tenantDb.run(tenantId, (tx) =>
      tx.payment.updateMany({
        where: { id: paymentId, status: 'PENDING' },
        data: { status: 'FAILED', failureCode, version: { increment: 1 } },
      }),
    );
  }

  authorizeAndQueue(input: {
    tenantId: string;
    paymentId: string;
    providerPaymentId: string;
    plan: QueuePlan | null;
    actor: string;
    now: Date;
  }): Promise<AuthorizeAndQueueResult> {
    return this.tenantDb.run(input.tenantId, async (tx) => {
      const { count } = await tx.payment.updateMany({
        where: { id: input.paymentId, status: 'PENDING' },
        data: { status: 'AUTHORIZED', providerPaymentId: input.providerPaymentId, authorizedAt: input.now, version: { increment: 1 } },
      });
      if (count === 0) return 'NOT_PENDING';
      if (input.plan && (await queueOrderInTx(tx, input.plan, input.actor))) return 'QUEUED';
      // The money is held but the order cannot print: release it, through the outbox like any settlement.
      await enqueueSettlementCommand(tx, input.tenantId, input.paymentId, 'VOID');
      return 'VOID_PENDING';
    });
  }

  findPayment(tenantId: string, paymentId: string): Promise<PaymentRecord | null> {
    return this.tenantDb.run(tenantId, (tx) => tx.payment.findUnique({ where: { id: paymentId }, select: RECORD }));
  }

  // ── webhooks ──

  async findTenantOfPayment(paymentId: string): Promise<string | null> {
    // SystemDb (D-103): the webhook names a payment, not a shop. Unique id lookup, then TenantDb.
    const row = await this.systemDb.run((tx) => tx.payment.findUnique({ where: { id: paymentId }, select: { tenantId: true } }));
    return row?.tenantId ?? null;
  }

  async isWebhookProcessed(provider: PaymentProviderName, eventId: string): Promise<boolean> {
    const row = await this.systemDb.run((tx) =>
      tx.webhookEvent.findUnique({ where: { provider_providerEventId: { provider, providerEventId: eventId } }, select: { processedAt: true } }),
    );
    return row?.processedAt != null;
  }

  async markWebhookProcessed(provider: PaymentProviderName, event: PaymentWebhookEvent, now: Date): Promise<void> {
    await this.systemDb.run((tx) =>
      tx.webhookEvent.upsert({
        where: { provider_providerEventId: { provider, providerEventId: event.eventId } },
        create: { provider, providerEventId: event.eventId, type: event.type, payload: { ...event }, processedAt: now },
        update: { processedAt: now },
      }),
    );
  }

  async recordSettled(tenantId: string, paymentId: string, to: 'CAPTURED' | 'VOIDED', now: Date): Promise<void> {
    await this.tenantDb.run(tenantId, (tx) =>
      tx.payment.updateMany({
        where: { id: paymentId, status: 'AUTHORIZED' },
        data: { status: to, ...(to === 'CAPTURED' ? { capturedAt: now } : { voidedAt: now }), version: { increment: 1 } },
      }),
    );
  }

  // ── settlement relay ──

  claimSettlements(input: { now: Date; limit: number; leaseUntil: Date; maxAttempts: number }): Promise<SettlementCommand[]> {
    // SystemDb (D-101): the outbox holds commands of every shop. SKIP LOCKED lets several API instances
    // claim in parallel without taking the same row; the lease (available_at) keeps it theirs after commit.
    return this.systemDb.run(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string; tenant_id: string | null; aggregate_id: string; type: string; attempts: number }[]>`
        SELECT id, tenant_id, aggregate_id, type, attempts FROM outbox_events
        WHERE published_at IS NULL
          AND available_at <= ${input.now}
          AND type IN (${Prisma.join(Object.values(SETTLEMENT_TYPES))})
          AND attempts < ${input.maxAttempts}
        ORDER BY available_at
        LIMIT ${input.limit}
        FOR UPDATE SKIP LOCKED`;
      if (rows.length === 0) return [];
      await tx.outboxEvent.updateMany({
        where: { id: { in: rows.map((r) => r.id) } },
        data: { attempts: { increment: 1 }, availableAt: input.leaseUntil },
      });
      return rows
        .filter((r): r is typeof r & { tenant_id: string } => r.tenant_id !== null)
        .map((r) => ({
          outboxId: r.id,
          tenantId: r.tenant_id,
          paymentId: r.aggregate_id,
          action: r.type === SETTLEMENT_TYPES.CAPTURE ? 'CAPTURE' : 'VOID',
          attempts: r.attempts + 1,
        }));
    });
  }

  async completeSettlement(command: SettlementCommand, now: Date): Promise<void> {
    const to = command.action === 'CAPTURE' ? 'CAPTURED' : 'VOIDED';
    await this.tenantDb.run(command.tenantId, async (tx) => {
      await tx.payment.updateMany({
        where: { id: command.paymentId, status: 'AUTHORIZED' },
        data: { status: to, ...(to === 'CAPTURED' ? { capturedAt: now } : { voidedAt: now }), version: { increment: 1 } },
      });
      await tx.outboxEvent.update({ where: { id: command.outboxId }, data: { publishedAt: now } });
    });
  }

  async dropSettlement(command: SettlementCommand, now: Date): Promise<void> {
    await this.tenantDb.run(command.tenantId, (tx) => tx.outboxEvent.update({ where: { id: command.outboxId }, data: { publishedAt: now } }));
  }

  async retrySettlementAt(command: SettlementCommand, at: Date): Promise<void> {
    await this.tenantDb.run(command.tenantId, (tx) => tx.outboxEvent.update({ where: { id: command.outboxId }, data: { availableAt: at } }));
  }

  // ── sweeps ──

  findStalePending(input: { before: Date; limit: number }): Promise<StalePendingPayment[]> {
    // SystemDb (D-107): read-only, by state and age (index payments(status, created_at)). Every change that
    // follows goes through TenantDb and only applies if the payment is still PENDING.
    return this.systemDb.run((tx) =>
      tx.payment
        .findMany({
          where: { status: 'PENDING', createdAt: { lt: input.before } },
          orderBy: { createdAt: 'asc' },
          take: input.limit,
          select: { id: true, tenantId: true, orderId: true, createdAt: true },
        })
        .then((rows) => rows.map((r) => ({ tenantId: r.tenantId, paymentId: r.id, orderId: r.orderId, createdAt: r.createdAt }))),
    );
  }

  async purgeWebhookEvents(before: Date): Promise<number> {
    // SystemDb (D-109): webhook_events has no tenant and no RLS. Only processed events: an unprocessed one
    // is a webhook we failed to act on, kept for whoever looks into it.
    const { count } = await this.systemDb.run((tx) =>
      tx.webhookEvent.deleteMany({ where: { processedAt: { not: null }, receivedAt: { lt: before } } }),
    );
    return count;
  }
}
