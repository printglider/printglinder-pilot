import { Inject, Injectable, Logger } from '@nestjs/common';
import { CLOCK, type Clock } from '../../../infrastructure/clock/clock.module.js';
import { PAYMENT_GATEWAY, PaymentProviderUnavailableError, type PaymentGateway } from './payment-gateway.port.js';
import { PAYMENT_REPOSITORY, type PaymentRepository, type StalePendingPayment } from './payment.repository.port.js';
import { PayOrder } from './pay-order.use-case.js';

/** A PENDING payment younger than this is left alone: the checkout may still be retrying it (D-100). */
export const PENDING_CHECK_AFTER_MS = 2 * 60_000;
/** If the provider still knows nothing after this long, the card was never authorized: the payment FAILS. */
export const PENDING_GIVE_UP_AFTER_MS = 15 * 60_000;
/** failure_code of a payment the provider never saw. */
export const NOT_AUTHORIZED_CODE = 'NOT_AUTHORIZED';
/** Who appears in the order history when this sweep queues an order. */
export const PAYMENT_SWEEP_ACTOR = 'payment-sweep';
const BATCH = 20;

/**
 * Sweep (D-107): a payment stays PENDING when our authorize call got no answer (D-100). Normally the checkout
 * retries with the same key, or the webhook arrives (D-103). If neither happens, this sweep asks the provider.
 *
 * - AUTHORIZED: same path as the webhook, so the order prints (or, if it changed meanwhile, the hold is voided).
 * - DECLINED: the payment FAILS with the provider's code.
 * - NOT_FOUND: wait; after PENDING_GIVE_UP_AFTER_MS the payment FAILS as NOT_AUTHORIZED, which frees the order
 *   for another attempt or for the abandoned-orders sweep (D-106).
 * - Provider unavailable: try again next pass.
 *
 * Safe with several API instances: every write only applies while the payment is still PENDING.
 */
@Injectable()
export class ResolvePendingPayments {
  private readonly log = new Logger('ResolvePendingPayments');

  constructor(
    @Inject(PAYMENT_REPOSITORY) private readonly payments: PaymentRepository,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway,
    private readonly payOrder: PayOrder,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** One pass over the oldest stale payments. Returns how many changed. */
  async runOnce(): Promise<number> {
    const now = this.clock.now();
    const stale = await this.payments.findStalePending({ before: new Date(now.getTime() - PENDING_CHECK_AFTER_MS), limit: BATCH });
    let changed = 0;
    for (const p of stale) {
      try {
        if (await this.resolve(p, now)) changed++;
      } catch (error) {
        if (!(error instanceof PaymentProviderUnavailableError)) throw error;
        this.log.warn(`provider unavailable looking up payment ${p.paymentId}; next pass retries`);
      }
    }
    return changed;
  }

  private async resolve(p: StalePendingPayment, now: Date): Promise<boolean> {
    const found = await this.gateway.lookup({ idempotencyKey: p.paymentId, referenceId: p.paymentId });
    switch (found.outcome) {
      case 'AUTHORIZED': {
        const outcome = await this.payOrder.authorizeAndQueue(p.tenantId, p.orderId, p.paymentId, found.providerPaymentId, PAYMENT_SWEEP_ACTOR);
        if (outcome !== 'NOT_PENDING') this.log.log(`payment ${p.paymentId} was authorized at the provider: ${outcome}`);
        return outcome !== 'NOT_PENDING';
      }
      case 'DECLINED':
        await this.payments.markFailed(p.tenantId, p.paymentId, found.code);
        return true;
      case 'NOT_FOUND':
        if (now.getTime() - p.createdAt.getTime() < PENDING_GIVE_UP_AFTER_MS) return false;
        await this.payments.markFailed(p.tenantId, p.paymentId, NOT_AUTHORIZED_CODE);
        this.log.warn(`payment ${p.paymentId} unknown to the provider after ${PENDING_GIVE_UP_AFTER_MS / 60_000} min: FAILED`);
        return true;
    }
  }
}

/** Old processed webhook events are only kept while a provider could still resend them (D-109). */
export const WEBHOOK_RETENTION_MS = 30 * 24 * 60 * 60_000;

@Injectable()
export class PurgeWebhookEvents {
  private readonly log = new Logger('PurgeWebhookEvents');

  constructor(
    @Inject(PAYMENT_REPOSITORY) private readonly payments: PaymentRepository,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async run(): Promise<number> {
    const removed = await this.payments.purgeWebhookEvents(new Date(this.clock.now().getTime() - WEBHOOK_RETENTION_MS));
    if (removed > 0) this.log.log(`${removed} old webhook event(s) deleted`);
    return removed;
  }
}
