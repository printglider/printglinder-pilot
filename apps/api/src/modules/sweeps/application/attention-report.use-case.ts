import { Inject, Injectable, Logger } from '@nestjs/common';
import { CLOCK, type Clock } from '../../../infrastructure/clock/clock.module.js';
import { MAX_SETTLEMENT_ATTEMPTS } from '../../payments/application/settle-payments.use-case.js';

/** Square holds an authorization ~6 days, Stripe 7: from 5 days on a person must decide now (D-108). */
export const AUTHORIZATION_WARN_AFTER_MS = 5 * 24 * 60 * 60_000;
/** A document or a print job with no progress for this long is stuck. */
export const STUCK_AFTER_MS = 10 * 60_000;
/** Order ids listed per item: enough to find them, not a dump. */
export const SAMPLE_SIZE = 10;

export interface AttentionItem {
  readonly count: number;
  /** Up to SAMPLE_SIZE order ids, oldest first. Ids only: no customer data in logs. */
  readonly orderIds: readonly string[];
}

/** What needs a person at the shop or on the team. Every shop at once: a platform view (D-108). */
export interface AttentionSummary {
  /** NEEDS_ATTENTION or PARTIAL with the money still held: the shop must capture, void or reprint. */
  readonly awaitingDecision: AttentionItem;
  /** Authorizations about to expire, whatever the order's state: after that the money is lost. */
  readonly authorizationsExpiring: AttentionItem;
  /** Captures or voids that gave up after their last retry (D-101). */
  readonly settlementsFailed: AttentionItem;
  /** Uploaded documents the doc-worker has not finished: the worker may be down. */
  readonly documentsStuck: AttentionItem;
  /** Print jobs the connector never acknowledged: connector offline or lost. */
  readonly jobsUnacknowledged: AttentionItem;
}

export interface AttentionRepository {
  /** SystemDb: counts and sample ids, read only. */
  /** Every shop, or only `tenantId` (admin, D-114). */
  summarize(input: { tenantId?: string; authorizedBefore: Date; stuckBefore: Date; maxSettlementAttempts: number; sample: number }): Promise<AttentionSummary>;
}

export const ATTENTION_REPOSITORY = Symbol('ATTENTION_REPOSITORY');

/**
 * Sweep (D-108): until emails exist (phase 2, D-105), what needs a person is written to the log every hour, where
 * an alarm can pick it up. The admin (block 6) will show the same summary to each shop.
 */
@Injectable()
export class AttentionReport {
  private readonly log = new Logger('AttentionReport');

  constructor(
    @Inject(ATTENTION_REPOSITORY) private readonly repository: AttentionRepository,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async run(): Promise<AttentionSummary> {
    const summary = await this.summarize();
    const items = Object.entries(summary).filter(([, item]) => item.count > 0);
    if (items.length > 0) {
      const lines = items.map(([name, item]) => `${name}=${item.count} [${item.orderIds.join(', ')}]`);
      this.log.warn(`needs a person: ${lines.join('; ')}`);
    }
    return summary;
  }

  /** The same summary for one shop: what its admin shows (D-114). Nothing is logged. */
  forTenant(tenantId: string): Promise<AttentionSummary> {
    return this.summarize(tenantId);
  }

  private summarize(tenantId?: string): Promise<AttentionSummary> {
    const now = this.clock.now().getTime();
    return this.repository.summarize({
      ...(tenantId ? { tenantId } : {}),
      authorizedBefore: new Date(now - AUTHORIZATION_WARN_AFTER_MS),
      stuckBefore: new Date(now - STUCK_AFTER_MS),
      maxSettlementAttempts: MAX_SETTLEMENT_ATTEMPTS,
      sample: SAMPLE_SIZE,
    });
  }
}
