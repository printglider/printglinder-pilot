import { Inject, Injectable, Logger } from '@nestjs/common';
import { decideJobEvent } from '@selfprint/domain';
import { CLOCK, type Clock } from '../../../infrastructure/clock/clock.module.js';
import type { AgentIdentity } from './agent.repository.port.js';
import { nextJobState, toOrderEvent, type AgentJobReport } from './job-state.js';
import { PRINT_JOB_REPOSITORY, type JobUpdate, type PrintJobRepository } from './print-job.repository.port.js';

export type RecordJobEventResult = 'APPLIED' | 'IGNORED' | 'UNKNOWN_JOB' | 'CONFLICT';

const MAX_ATTEMPTS = 3;

/**
 * Use case, step 19 of docs/flujo.md: the connector reports what happened to a job (D-097).
 * The job row records what the connector said; the order moves only as decideJobEvent allows (D-018).
 * Duplicates and out-of-order messages change nothing, so at-least-once delivery is safe.
 */
@Injectable()
export class RecordJobEvent {
  private readonly log = new Logger('RecordJobEvent');

  constructor(
    @Inject(PRINT_JOB_REPOSITORY) private readonly jobs: PrintJobRepository,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** `actor`: who the order history names, when it is not the connector itself (a person revoking it, D-118). */
  async execute(agent: AgentIdentity, jobId: string, report: AgentJobReport, actor?: string): Promise<RecordJobEventResult> {
    // Optimistic lock on the order: if a customer or another message moved it meanwhile, read again.
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const job = await this.jobs.findForEvent(agent, jobId);
      // Not this agent's job (or not this shop's): never act on it. Logged, and acked so it stops resending.
      if (!job) {
        this.log.warn(`agent ${agent.agentId} reported unknown job ${jobId} (${report.type})`);
        return 'UNKNOWN_JOB';
      }

      const nextState = nextJobState(job.state, report);
      const jobUpdate: JobUpdate | null = nextState && {
        fromState: job.state,
        state: nextState,
        ...('ippJobId' in report ? { ippJobId: report.ippJobId } : {}),
        ...('impressionsCompleted' in report ? { impressionsCompleted: report.impressionsCompleted } : {}),
        ...(report.type === 'job.failed' ? { errorCode: report.errorCode } : {}),
        ...(report.type === 'job.rejected' ? { errorCode: report.reason } : {}),
        acked: report.type === 'job.accepted',
        finished: nextState === 'DONE' || nextState === 'FAILED' || nextState === 'UNKNOWN' || nextState === 'REJECTED',
      };

      const decision = decideJobEvent(job.order.status, toOrderEvent(report), job.expectedImpressions);
      if (decision.action === 'CONFLICT') {
        // E.g. "printed" for an order already cancelled. A person must look at it; the alert itself
        // (email, admin panel) comes with the outbox in block 5. The job row still records the report.
        this.log.warn(`conflict on order ${job.orderId}: ${report.type} while ${job.order.status} (would go to ${decision.target})`);
      }
      const orderChange =
        decision.action === 'TRANSITION'
          ? {
              orderId: job.orderId,
              expectedVersion: job.order.version,
              from: job.order.status,
              to: decision.to,
              reason: report.type,
              data: {
                jobId,
                impressionsCompleted: 'impressionsCompleted' in report ? report.impressionsCompleted : null,
                errorCode: report.type === 'job.failed' ? report.errorCode : report.type === 'job.rejected' ? report.reason : null,
              },
            }
          : null;

      if (!jobUpdate && !orderChange) return decision.action === 'CONFLICT' ? 'CONFLICT' : 'IGNORED';
      const saved = await this.jobs.saveEvent({ agent, jobId, job: jobUpdate, order: orderChange, now: this.clock.now(), ...(actor ? { actor } : {}) });
      if (saved) return decision.action === 'CONFLICT' ? 'CONFLICT' : 'APPLIED';
    }
    // Still racing after several tries: do not ack, the connector will resend and we try again.
    throw new Error(`order of job ${jobId} kept changing; event not recorded`);
  }
}
