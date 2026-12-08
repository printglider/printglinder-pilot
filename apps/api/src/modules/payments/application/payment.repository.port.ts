import type { OrderStatus, PaymentStatus } from '@selfprint/domain';
import type { QueuePlan } from '../../agents/application/print-job.repository.port.js';
import type { PaymentProviderName, PaymentWebhookEvent } from './payment-gateway.port.js';

export interface PaymentRecord {
  readonly id: string;
  readonly orderId: string;
  readonly status: PaymentStatus;
  readonly providerPaymentId: string | null;
  readonly failureCode: string | null;
  readonly amountCents: number;
  readonly platformFeeCents: number;
}

/** What paying an order needs to know, read in the tenant's scope. */
export interface PayContext {
  readonly order: {
    readonly status: OrderStatus;
    readonly shortCode: string;
    readonly totalCents: number | null;
    readonly platformFeeCents: number | null;
    /** The shop's account at the provider (after OAuth); null until connected. */
    readonly merchantId: string | null;
  } | null;
  /** The payment already started with this Idempotency-Key, if any (D-100). */
  readonly existing: PaymentRecord | null;
}

export type StartPaymentResult =
  | { readonly ok: true; readonly payment: PaymentRecord }
  | { readonly ok: false; readonly reason: 'INVALID_ORDER_STATE' | 'PAYMENT_IN_PROGRESS' };

export type AuthorizeAndQueueResult =
  /** Payment AUTHORIZED and order QUEUED, in one transaction. */
  | 'QUEUED'
  /** Payment AUTHORIZED, but the order could not be queued: a VOID is in the outbox (D-102). */
  | 'VOID_PENDING'
  /** The payment was no longer PENDING (a webhook or a parallel retry got there first): nothing written. */
  | 'NOT_PENDING';

/** One settlement command taken from the outbox by the relay (D-101). */
export interface SettlementCommand {
  readonly outboxId: string;
  readonly tenantId: string;
  readonly paymentId: string;
  readonly action: 'CAPTURE' | 'VOID';
  /** Including this one. */
  readonly attempts: number;
}

/** Persistence of payments. Tenant data goes through TenantDb; the two lookups marked SystemDb are D-103/D-101. */
export interface PaymentRepository {
  loadPayContext(tenantId: string, orderId: string, requestKey: string): Promise<PayContext>;

  /**
   * Creates the PENDING payment for this Idempotency-Key, with the order row locked, so two requests with
   * different keys cannot both authorize a card for the same order. If a payment with the same key appears
   * meanwhile, returns that one.
   */
  start(input: {
    tenantId: string;
    orderId: string;
    requestKey: string;
    provider: PaymentProviderName;
    amountCents: number;
    platformFeeCents: number;
  }): Promise<StartPaymentResult>;

  markFailed(tenantId: string, paymentId: string, failureCode: string): Promise<void>;

  /**
   * Pay = print, in one transaction: payment PENDING -> AUTHORIZED and, if `plan` is given and the order did not
   * move, order QUOTED -> QUEUED with its print job. Otherwise the authorization is voided through the outbox.
   */
  authorizeAndQueue(input: {
    tenantId: string;
    paymentId: string;
    providerPaymentId: string;
    plan: QueuePlan | null;
    actor: string;
    now: Date;
  }): Promise<AuthorizeAndQueueResult>;

  findPayment(tenantId: string, paymentId: string): Promise<PaymentRecord | null>;

  // ── webhooks (D-103) ──

  /** SystemDb: the tenant of a payment, by its id, before the tenant is known. */
  findTenantOfPayment(paymentId: string): Promise<string | null>;

  /** True if this provider event was already processed completely. */
  isWebhookProcessed(provider: PaymentProviderName, eventId: string): Promise<boolean>;

  /** Stores the event (once) and marks it processed. */
  markWebhookProcessed(provider: PaymentProviderName, event: PaymentWebhookEvent, now: Date): Promise<void>;

  /** A capture or void done outside our relay (provider dashboard, or our own call whose answer was lost). */
  recordSettled(tenantId: string, paymentId: string, to: 'CAPTURED' | 'VOIDED', now: Date): Promise<void>;

  // ── settlement relay (D-101) ──

  /**
   * SystemDb: takes up to `limit` due capture/void commands and leases them until `leaseUntil`, so another
   * API instance does not take them meanwhile. Commands that reached `maxAttempts` are not taken again.
   */
  claimSettlements(input: { now: Date; limit: number; leaseUntil: Date; maxAttempts: number }): Promise<SettlementCommand[]>;

  /** Payment AUTHORIZED -> CAPTURED/VOIDED and the command marked done, in one transaction. */
  completeSettlement(command: SettlementCommand, now: Date): Promise<void>;

  /** Nothing left to do (the payment is no longer AUTHORIZED): mark the command done. */
  dropSettlement(command: SettlementCommand, now: Date): Promise<void>;

  retrySettlementAt(command: SettlementCommand, at: Date): Promise<void>;

  // ── sweeps (D-107, D-109) ──

  /** SystemDb: PENDING payments of every shop created before `before`, oldest first. */
  findStalePending(input: { before: Date; limit: number }): Promise<StalePendingPayment[]>;

  /** SystemDb: deletes processed webhook events received before `before`. Returns how many. */
  purgeWebhookEvents(before: Date): Promise<number>;
}

export interface StalePendingPayment {
  readonly tenantId: string;
  readonly paymentId: string;
  readonly orderId: string;
  readonly createdAt: Date;
}

export const PAYMENT_REPOSITORY = Symbol('PAYMENT_REPOSITORY');
