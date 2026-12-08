import type { JobEvent } from '@selfprint/domain';

/** print_jobs.state, as stored (Prisma enum PrintJobState). */
export type PrintJobState = 'DISPATCHED' | 'RECEIVED' | 'DOWNLOADING' | 'SUBMITTED' | 'PRINTING' | 'DONE' | 'FAILED' | 'UNKNOWN' | 'REJECTED';

export const FINAL_JOB_STATES: ReadonlySet<PrintJobState> = new Set(['DONE', 'FAILED', 'UNKNOWN', 'REJECTED']);

const RANK: Record<PrintJobState, number> = {
  DISPATCHED: 0,
  RECEIVED: 1,
  DOWNLOADING: 2,
  SUBMITTED: 3,
  PRINTING: 4,
  DONE: 5,
  FAILED: 5,
  UNKNOWN: 5,
  REJECTED: 5,
};

/** One job.* message from the connector, reduced to what print_jobs stores. */
export type AgentJobReport =
  | { readonly type: 'job.accepted' }
  | {
      readonly type: 'job.progress';
      readonly state: 'SUBMITTED' | 'PRINTING';
      readonly ippJobId: number | null;
      readonly impressionsCompleted: number | null;
    }
  | { readonly type: 'job.completed'; readonly ippJobId: number | null; readonly impressionsCompleted: number | null }
  | {
      readonly type: 'job.failed';
      readonly outcome: 'NOT_PRINTED' | 'PARTIAL' | 'UNKNOWN';
      readonly impressionsCompleted: number | null;
      readonly errorCode: string;
    }
  | { readonly type: 'job.rejected'; readonly reason: string };

export function targetJobState(report: AgentJobReport): PrintJobState {
  switch (report.type) {
    case 'job.accepted':
      return 'RECEIVED';
    case 'job.progress':
      return report.state;
    case 'job.completed':
      return 'DONE';
    case 'job.failed':
      return report.outcome === 'UNKNOWN' ? 'UNKNOWN' : 'FAILED';
    case 'job.rejected':
      return 'REJECTED';
  }
}

/**
 * New state of the job, or null when the report changes nothing: a duplicate, a late progress after
 * a later state, or anything after a final state (messages are at-least-once and may arrive out of order).
 */
export function nextJobState(current: PrintJobState, report: AgentJobReport): PrintJobState | null {
  if (FINAL_JOB_STATES.has(current)) return null;
  const target = targetJobState(report);
  return RANK[target] > RANK[current] ? target : null;
}

/** The same report, in the terms of the order state machine (decideJobEvent in @selfprint/domain). */
export function toOrderEvent(report: AgentJobReport): JobEvent {
  switch (report.type) {
    case 'job.accepted':
      return { kind: 'ACCEPTED' };
    case 'job.progress':
      return { kind: 'PROGRESS' };
    case 'job.completed':
      return { kind: 'COMPLETED', impressionsCompleted: report.impressionsCompleted };
    case 'job.failed':
      return { kind: 'FAILED' };
    case 'job.rejected':
      return { kind: 'REJECTED' };
  }
}
