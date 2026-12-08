import { Inject, Injectable } from '@nestjs/common';
import { newId } from '@selfprint/db';
import { canTransitionOrder } from '@selfprint/domain';
import { CLOCK, type Clock } from '../../../infrastructure/clock/clock.module.js';
import { AGENT_NOTIFIER, PRINT_JOB_REPOSITORY, type AgentNotifier, type PrintJobRepository } from './print-job.repository.port.js';

export type DispatchPrintJobResult =
  | { readonly ok: true; readonly jobId: string }
  | {
      readonly ok: false;
      readonly reason: 'ORDER_NOT_FOUND' | 'INVALID_ORDER_STATE' | 'QUOTE_EXPIRED' | 'PRINTER_NOT_ACCEPTING_ORDERS' | 'CONCURRENT_UPDATE';
    };

/**
 * Use case, step 15 of docs/flujo.md: a paid order goes to its printer (D-093).
 * Pay = print: block 4 calls this when the payment is authorized. Until then, only the development
 * endpoint does (D-094).
 *
 * The job is stored as DISPATCHED. Delivery to the connector is the gateway's job: right away if the agent is
 * connected to this API instance, otherwise on its next poll or reconnect (D-096). So a queued order is never lost
 * because a socket was down at the wrong moment.
 */
@Injectable()
export class DispatchPrintJob {
  constructor(
    @Inject(PRINT_JOB_REPOSITORY) private readonly jobs: PrintJobRepository,
    @Inject(AGENT_NOTIFIER) private readonly notifier: AgentNotifier,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async execute(input: { tenantId: string; orderId: string; actor: string }): Promise<DispatchPrintJobResult> {
    const ctx = await this.jobs.loadDispatchContext(input.tenantId, input.orderId);
    if (!ctx) return { ok: false, reason: 'ORDER_NOT_FOUND' };
    if (ctx.status !== 'QUOTED' || !canTransitionOrder(ctx.status, 'QUEUED') || ctx.impressions === null) {
      return { ok: false, reason: 'INVALID_ORDER_STATE' };
    }
    if (!ctx.quoteExpiresAt || ctx.quoteExpiresAt <= this.clock.now()) return { ok: false, reason: 'QUOTE_EXPIRED' };
    const agentId = ctx.printer.agentId;
    if (!agentId || !ctx.printer.enabled) return { ok: false, reason: 'PRINTER_NOT_ACCEPTING_ORDERS' };

    const jobId = newId();
    const queued = await this.jobs.queue({
      tenantId: input.tenantId,
      orderId: input.orderId,
      expectedVersion: ctx.version,
      jobId,
      attempt: ctx.previousAttempts + 1,
      printerId: ctx.printer.id,
      agentId,
      expectedImpressions: ctx.impressions,
      actor: input.actor,
    });
    if (!queued) return { ok: false, reason: 'CONCURRENT_UPDATE' };

    this.notifier.jobsAvailable(agentId);
    return { ok: true, jobId };
  }
}
