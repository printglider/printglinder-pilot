import type { OrderStatus, PaymentStatus } from '@selfprint/domain';
import type { PrintJobState } from '../../agents/application/job-state.js';
import type { QueuePlan } from '../../agents/application/print-job.repository.port.js';
import type { AdminRole } from './admin-identity.port.js';

export interface AdminUser {
  readonly id: string;
  readonly email: string;
}

export interface AdminOrderDetail {
  readonly id: string;
  readonly shortCode: string;
  readonly status: OrderStatus;
  readonly totalCents: number | null;
  readonly impressions: number | null;
  readonly printer: { readonly id: string; readonly name: string };
  readonly createdAt: Date;
  /** A test page printed from the admin (D-149): no customer and no payment. */
  readonly isTest: boolean;
  readonly payment: {
    readonly status: PaymentStatus;
    readonly amountCents: number;
    readonly authorizedAt: Date | null;
    /** A capture or void is already queued in the outbox (D-101). */
    readonly settling: boolean;
  } | null;
  readonly jobs: readonly {
    readonly attempt: number;
    readonly state: PrintJobState;
    readonly expectedImpressions: number;
    readonly impressionsCompleted: number | null;
    readonly errorCode: string | null;
    readonly dispatchedAt: Date;
  }[];
  readonly history: readonly {
    readonly from: OrderStatus | null;
    readonly to: OrderStatus;
    readonly actor: string;
    readonly reason: string | null;
    readonly at: Date;
  }[];
}

/** What a person decided for an order a human must resolve (D-113). */
export type ResolutionAction = 'CAPTURE' | 'VOID' | 'REPRINT';

export type ResolveResult =
  | { readonly ok: true; readonly orderStatus: OrderStatus }
  | { readonly ok: false; readonly reason: 'ORDER_NOT_FOUND' | 'INVALID_ORDER_STATE' | 'NO_AUTHORIZED_PAYMENT' | 'ALREADY_SETTLING' | 'ORDER_CHANGED' };

export interface AdminRepository {
  /** The user behind a verified login, by the provider's id (users has no tenant). */
  findUser(authProviderId: string): Promise<AdminUser | null>;

  /** SystemDb (D-112): the shops a user belongs to, by its unique id, to pick one in the admin. */
  findMemberships(userId: string): Promise<{ tenantId: string; tenantName: string; role: AdminRole }[]>;

  /** The user's role in this shop, in the shop's own scope. Null: not a member. */
  findRole(tenantId: string, userId: string): Promise<AdminRole | null>;

  findOrderDetail(tenantId: string, orderId: string): Promise<AdminOrderDetail | null>;

  /**
   * CAPTURE or VOID, with the order row locked (D-113):
   * - NEEDS_ATTENTION -> COMPLETED (capture) or CANCELLED (void), and the command to the outbox in the same
   *   transaction (enqueueSettlement, D-101);
   * - PARTIAL (final state): only the money moves; the decision is written to the history.
   */
  settle(input: { tenantId: string; orderId: string; action: 'CAPTURE' | 'VOID'; actor: string }): Promise<ResolveResult>;

  /** REPRINT: NEEDS_ATTENTION -> QUEUED with a new print job, only while the money is still held. */
  reprint(plan: QueuePlan, actor: string): Promise<ResolveResult>;
}

export const ADMIN_REPOSITORY = Symbol('ADMIN_REPOSITORY');
