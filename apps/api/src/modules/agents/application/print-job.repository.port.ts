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
  /** ippUri null: not linked to a device yet, so it cannot print (D-131). */
  readonly printer: { readonly id: string; readonly agentId: string | null; readonly ippUri: string | null; readonly enabled: boolean };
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

/**
 * Everything needed to queue an order (step 15 of docs/flujo.md), decided by DispatchPrintJob.plan and saved by
 * `queueOrderInTx` inside the payment's transaction (D-102).
 */
export interface QueuePlan {
  readonly tenantId: string;
  readonly orderId: string;
  /** Order version read by the plan: queuing only applies if nobody moved the order since. */
  readonly expectedVersion: number;
  /** QUOTED when the customer pays (D-102); NEEDS_ATTENTION when staff decide to reprint (D-113). */
  readonly from: 'QUOTED' | 'NEEDS_ATTENTION';
  readonly jobId: string;
  readonly attempt: number;
  readonly printerId: string;
  readonly agentId: string;
  readonly expectedImpressions: number;
}

/** Persistence of print jobs. Every method runs in the tenant's RLS scope (TenantDb). */
export interface PrintJobRepository {
  loadDispatchContext(tenantId: string, orderId: string): Promise<DispatchContext | null>;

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
    /** Who the order history names. Default `agent:<agentId>`; a person when they decided it (revoking, D-118). */
    actor?: string;
  }): Promise<boolean>;
}

export const PRINT_JOB_REPOSITORY = Symbol('PRINT_JOB_REPOSITORY');

/**
 * Tells the gateway that something changed for an agent, so a socket connected to THIS instance reacts right away.
 * A socket on another instance catches up on that instance's next tick, from the database (D-096, D-117, D-118).
 */
export interface AgentNotifier {
  jobsAvailable(agentId: string): void;
  /** Its printers changed (config_version went up): send config.sync again. */
  configChanged(agentId: string): void;
  /** Its key no longer works (revoked, or replaced by a new pairing code): close the socket with 4401. */
  credentialsRevoked(agentId: string): void;
  /** The admin asked it for a printer discovery: send printers.discover (D-133). */
  discoveryRequested(agentId: string): void;
}

export const AGENT_NOTIFIER = Symbol('AGENT_NOTIFIER');

/** Presigned download of the clean PDF for the connector (D-024). */
export interface JobDocumentUrls {
  signedUrl(cleanKey: string): Promise<{ url: string; expiresAt: Date }>;
}

export const JOB_DOCUMENT_URLS = Symbol('JOB_DOCUMENT_URLS');
