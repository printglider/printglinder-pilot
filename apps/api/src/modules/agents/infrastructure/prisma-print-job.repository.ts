import { Injectable } from '@nestjs/common';
import type { TenantTx } from '@selfprint/db';
import type { OrderStatus } from '@selfprint/domain';
import { TenantDb } from '../../../infrastructure/database/database.module.js';
import { enqueueSettlement } from '../../payments/infrastructure/settlement-outbox.js';
import type { AgentIdentity } from '../application/agent.repository.port.js';
import type {
  DispatchableJob,
  DispatchContext,
  JobForEvent,
  JobUpdate,
  PrintJobRepository,
  QueuePlan,
} from '../application/print-job.repository.port.js';

const OPEN_STATES = ['DISPATCHED', 'RECEIVED', 'DOWNLOADING', 'SUBMITTED', 'PRINTING'] as const;

@Injectable()
export class PrismaPrintJobRepository implements PrintJobRepository {
  constructor(private readonly tenantDb: TenantDb) {}

  loadDispatchContext(tenantId: string, orderId: string): Promise<DispatchContext | null> {
    return this.tenantDb.run(tenantId, async (tx) => {
      const o = await tx.order.findUnique({
        where: { id: orderId },
        select: {
          status: true,
          version: true,
          quoteExpiresAt: true,
          impressions: true,
          printer: { select: { id: true, agentId: true, ippUri: true, enabled: true } },
          _count: { select: { jobs: true } },
        },
      });
      if (!o) return null;
      return {
        tenantId,
        status: o.status,
        version: o.version,
        quoteExpiresAt: o.quoteExpiresAt,
        impressions: o.impressions,
        printer: o.printer,
        previousAttempts: o._count.jobs,
      };
    });
  }

  findOpenJobs(agent: AgentIdentity): Promise<DispatchableJob[]> {
    return this.tenantDb.run(agent.tenantId, async (tx) => {
      const jobs = await tx.printJob.findMany({
        where: { agentId: agent.agentId, state: { in: [...OPEN_STATES] } },
        orderBy: { dispatchedAt: 'asc' },
        select: {
          id: true,
          orderId: true,
          printerId: true,
          state: true,
          expectedImpressions: true,
          order: {
            select: {
              shortCode: true,
              paperSize: true,
              colorMode: true,
              duplex: true,
              copies: true,
              document: { select: { cleanKey: true, sha256: true, cleanSizeBytes: true, pageCount: true } },
            },
          },
        },
      });
      const result: DispatchableJob[] = [];
      for (const j of jobs) {
        const { order } = j;
        const doc = order.document;
        // A queued order always has options and a clean document (QUOTED needs both). Guard anyway:
        // a broken row is skipped and logged by nobody here, rather than crashing the whole session.
        if (!order.paperSize || !order.colorMode || order.duplex === null || order.copies === null) continue;
        if (!doc?.cleanKey || !doc.sha256 || !doc.cleanSizeBytes || !doc.pageCount) continue;
        result.push({
          jobId: j.id,
          orderId: j.orderId,
          printerId: j.printerId,
          shortCode: order.shortCode,
          state: j.state,
          expectedImpressions: j.expectedImpressions,
          options: { paperSize: order.paperSize, colorMode: order.colorMode, duplex: order.duplex, copies: order.copies },
          document: { cleanKey: doc.cleanKey, sha256: doc.sha256, sizeBytes: doc.cleanSizeBytes, pageCount: doc.pageCount },
        });
      }
      return result;
    });
  }

  findForEvent(agent: AgentIdentity, jobId: string): Promise<JobForEvent | null> {
    return this.tenantDb.run(agent.tenantId, async (tx) => {
      const j = await tx.printJob.findFirst({
        where: { id: jobId, agentId: agent.agentId },
        select: { id: true, orderId: true, state: true, expectedImpressions: true, order: { select: { status: true, version: true } } },
      });
      return j && { jobId: j.id, orderId: j.orderId, state: j.state, expectedImpressions: j.expectedImpressions, order: j.order };
    });
  }

  saveEvent(input: {
    agent: AgentIdentity;
    jobId: string;
    job: JobUpdate | null;
    order: { orderId: string; expectedVersion: number; from: OrderStatus; to: OrderStatus; reason: string; data: Record<string, string | number | null> } | null;
    now: Date;
    actor?: string;
  }): Promise<boolean> {
    const { agent, job, order, now } = input;
    return this.tenantDb.run(agent.tenantId, async (tx) => {
      if (order) {
        const { count } = await tx.order.updateMany({
          where: { id: order.orderId, version: order.expectedVersion, status: order.from },
          data: { status: order.to, version: { increment: 1 } },
        });
        if (count === 0) return false;
        await tx.orderEvent.create({
          data: {
            tenantId: agent.tenantId,
            orderId: order.orderId,
            fromStatus: order.from,
            toStatus: order.to,
            actor: input.actor ?? `agent:${agent.agentId}`,
            reason: order.reason,
            data: order.data,
          },
        });
        // Completed -> capture; anything else that settles the money, in this same transaction (D-101).
        await enqueueSettlement(tx, agent.tenantId, order.orderId, order.to);
      }
      if (job) {
        const { count } = await tx.printJob.updateMany({
          where: { id: input.jobId, agentId: agent.agentId, state: job.fromState },
          data: {
            state: job.state,
            ...(job.ippJobId !== undefined ? { ippJobId: job.ippJobId } : {}),
            ...(job.impressionsCompleted !== undefined ? { impressionsCompleted: job.impressionsCompleted } : {}),
            ...(job.errorCode !== undefined ? { errorCode: job.errorCode } : {}),
            ...(job.acked ? { ackedAt: now } : {}),
            ...(job.finished ? { finishedAt: now } : {}),
          },
        });
        // The job moved meanwhile: undo the order change too (the transaction rolls back) and read again.
        if (count === 0) throw new JobChangedError();
      }
      return true;
    }).catch((error: unknown) => {
      if (error instanceof JobChangedError) return false;
      throw error;
    });
  }
}

class JobChangedError extends Error {}

/**
 * Step 15 of docs/flujo.md inside the caller's transaction: order QUOTED (or NEEDS_ATTENTION, a reprint) -> QUEUED (optimistic lock), a new
 * print_jobs row (DISPATCHED) and the history entry. False, with nothing written, if the order changed since
 * the plan was made. The payment flow calls it in the same transaction that marks the payment AUTHORIZED (D-102).
 */
export async function queueOrderInTx(tx: TenantTx, plan: QueuePlan, actor: string): Promise<boolean> {
  const { count } = await tx.order.updateMany({
    where: { id: plan.orderId, version: plan.expectedVersion, status: plan.from },
    data: { status: 'QUEUED', version: { increment: 1 } },
  });
  if (count === 0) return false;
  await tx.printJob.create({
    data: {
      id: plan.jobId,
      tenantId: plan.tenantId,
      orderId: plan.orderId,
      printerId: plan.printerId,
      agentId: plan.agentId,
      attempt: plan.attempt,
      expectedImpressions: plan.expectedImpressions,
    },
  });
  await tx.orderEvent.create({
    data: {
      tenantId: plan.tenantId,
      orderId: plan.orderId,
      fromStatus: plan.from,
      toStatus: 'QUEUED',
      actor,
      data: { jobId: plan.jobId, attempt: plan.attempt },
    },
  });
  return true;
}
