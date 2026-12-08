import type { OrderStatus, PrintOptions } from '@selfprint/domain';
import type { AgentIdentity } from './agent.repository.port.js';
import type { PrintJobState } from './job-state.js';

/** Everything needed to build a job.dispatch message, except the presigned URL. */
export interface DispatchableJob {
  readonly jobId: string;
  readonly orderId: string;
  readonly printerId: string;
  readonly shortCode: string;
  readonly state: PrintJobState;
  readonly expectedImpressions: number;
  readonly options: PrintOptions;
  readonly document: {
    readonly cleanKey: string;
    readonly sha256: string;
    readonly sizeBytes: number;
    readonly pageCount: number;
  };
}

/** What DispatchPrintJob reads before queuing an order. */
export interface DispatchContext {
  readonly tenantId: string;
  readonly status: OrderStatus;
  readonly version: number;
  readonly quoteExpiresAt: Date | null;
  readonly impressions: number | null;
  readonly printer: { readonly id: string; readonly agentId: string | null; readonly enabled: boolean };
  /** Number of print_jobs already created for the order; the new one is attempt + 1. */
  readonly previousAttempts: number;
}

/** A job as seen when one of its events arrives. */
export interface JobForEvent {
  readonly jobId: string;
  readonly orderId: string;
  readonly state: PrintJobState;
  readonly expectedImpressions: number;
  readonly order: { readonly status: OrderStatus; readonly version: number };
}

export interface JobUpdate {
  /** State read by findForEvent; the update only applies if the job is still there (no lost updates). */
  readonly fromState: PrintJobState;
  readonly state: PrintJobState;
  readonly ippJobId?: number | null;
  readonly impressionsCompleted?: number | null;
  readonly errorCode?: string;
  readonly acked?: boolean;
  readonly finished?: boolean;
}

/** Persistence of print jobs. Every method runs in the tenant's RLS scope (TenantDb). */
export interface PrintJobRepository {
  loadDispatchContext(tenantId: string, orderId: string): Promise<DispatchContext | null>;

  /**
   * Step 15 of docs/flujo.md, in one transaction: order QUOTED -> QUEUED (optimistic lock), a new
   * print_jobs row (DISPATCHED) and the history entry. False if the order changed in between.
   */
  queue(input: {
    tenantId: string;
    orderId: string;
    expectedVersion: number;
    jobId: string;
    attempt: number;
    printerId: string;
    agentId: string;
    expectedImpressions: number;
    actor: string;
  }): Promise<boolean>;

  /** Jobs of this agent that are not final yet (reconciliation after a reconnect, D-023). */
  findOpenJobs(agent: AgentIdentity): Promise<DispatchableJob[]>;

  findForEvent(agent: AgentIdentity, jobId: string): Promise<JobForEvent | null>;

  /**
   * Saves what a job.* message changed, in one transaction. `order` is applied with the optimistic lock;
   * returns false (nothing saved) if the order moved since `findForEvent`.
   */
  saveEvent(input: {
    agent: AgentIdentity;
    jobId: string;
    job: JobUpdate | null;
    order: { orderId: string; expectedVersion: number; from: OrderStatus; to: OrderStatus; reason: string; data: Record<string, string | number | null> } | null;
    now: Date;
  }): Promise<boolean>;
}

export const PRINT_JOB_REPOSITORY = Symbol('PRINT_JOB_REPOSITORY');

/** Tells the gateway that an agent has new work, so a connected socket gets it right away. */
export interface AgentNotifier {
  jobsAvailable(agentId: string): void;
}

export const AGENT_NOTIFIER = Symbol('AGENT_NOTIFIER');

/** Presigned download of the clean PDF for the connector (D-024). */
export interface JobDocumentUrls {
  signedUrl(cleanKey: string): Promise<{ url: string; expiresAt: Date }>;
}

export const JOB_DOCUMENT_URLS = Symbol('JOB_DOCUMENT_URLS');
