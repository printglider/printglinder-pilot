import { Inject, Injectable } from '@nestjs/common';
import { newId } from '@selfprint/db';
import { canTransitionOrder } from '@selfprint/domain';
import { CLOCK, type Clock } from '../../../infrastructure/clock/clock.module.js';
import {
  AGENT_NOTIFIER,
  PRINT_JOB_REPOSITORY,
  type AgentNotifier,
  type DispatchContext,
  type PrintJobRepository,
  type QueuePlan,
} from './print-job.repository.port.js';

export type DispatchRefusal = 'ORDER_NOT_FOUND' | 'INVALID_ORDER_STATE' | 'QUOTE_EXPIRED' | 'PRINTER_NOT_ACCEPTING_ORDERS';

export type DispatchPlanResult = { readonly ok: true; readonly plan: QueuePlan } | { readonly ok: false; readonly reason: DispatchRefusal };

/**
 * The connector that can print on this printer now, or null: it must be enabled and linked, that is, have a connector
 * and a device address (D-131). An unlinked printer is not in its connector's config.sync, so a job would be refused.
 */
function printableBy(printer: DispatchContext['printer']): string | null {
  return printer.enabled && printer.ippUri !== null ? printer.agentId : null;
}

/**
 * Step 15 of docs/flujo.md: a paid order goes to its printer (D-093).
 *
 * Pay = print: the payment flow asks for a plan BEFORE authorizing the card (so a customer is not charged for
 * an order that cannot print), and again right after, and saves it in the same transaction as the authorized
 * payment (`queueOrderInTx`, D-102). The job is stored as DISPATCHED; delivery to the connector is the
 * gateway's job (D-096), so a queued order is never lost because a socket was down at the wrong moment.
 */
@Injectable()
export class DispatchPrintJob {
  constructor(
    @Inject(PRINT_JOB_REPOSITORY) private readonly jobs: PrintJobRepository,
    @Inject(AGENT_NOTIFIER) private readonly notifier: AgentNotifier,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Can this order be queued now? If so, everything needed to queue it. Reads only. */
  async plan(input: { tenantId: string; orderId: string }): Promise<DispatchPlanResult> {
    const ctx = await this.jobs.loadDispatchContext(input.tenantId, input.orderId);
    if (!ctx) return { ok: false, reason: 'ORDER_NOT_FOUND' };
    if (ctx.status !== 'QUOTED' || !canTransitionOrder(ctx.status, 'QUEUED') || ctx.impressions === null) {
      return { ok: false, reason: 'INVALID_ORDER_STATE' };
    }
    if (!ctx.quoteExpiresAt || ctx.quoteExpiresAt <= this.clock.now()) return { ok: false, reason: 'QUOTE_EXPIRED' };
    const agentId = printableBy(ctx.printer);
    if (!agentId) return { ok: false, reason: 'PRINTER_NOT_ACCEPTING_ORDERS' };

    return {
      ok: true,
      plan: {
        tenantId: input.tenantId,
        orderId: input.orderId,
        expectedVersion: ctx.version,
        from: 'QUOTED',
        jobId: newId(),
        attempt: ctx.previousAttempts + 1,
        printerId: ctx.printer.id,
        agentId,
        expectedImpressions: ctx.impressions,
      },
    };
  }

  /**
   * Staff decided to print a NEEDS_ATTENTION order again (D-113): a new job, attempt + 1, same frozen quote.
   * The price freeze does not apply: the customer already paid. Whether the money is still held is checked
   * when saving (AdminRepository.reprint).
   */
  async planReprint(input: { tenantId: string; orderId: string }): Promise<DispatchPlanResult> {
    const ctx = await this.jobs.loadDispatchContext(input.tenantId, input.orderId);
    if (!ctx) return { ok: false, reason: 'ORDER_NOT_FOUND' };
    if (ctx.status !== 'NEEDS_ATTENTION' || !canTransitionOrder(ctx.status, 'QUEUED') || ctx.impressions === null) {
      return { ok: false, reason: 'INVALID_ORDER_STATE' };
    }
    const agentId = printableBy(ctx.printer);
    if (!agentId) return { ok: false, reason: 'PRINTER_NOT_ACCEPTING_ORDERS' };
    return {
      ok: true,
      plan: {
        tenantId: input.tenantId,
        orderId: input.orderId,
        expectedVersion: ctx.version,
        from: 'NEEDS_ATTENTION',
        jobId: newId(),
        attempt: ctx.previousAttempts + 1,
        printerId: ctx.printer.id,
        agentId,
        expectedImpressions: ctx.impressions,
      },
    };
  }

  /** After the plan was saved: a connected socket gets the job right away. */
  notify(plan: QueuePlan): void {
    this.notifier.jobsAvailable(plan.agentId);
  }
}
