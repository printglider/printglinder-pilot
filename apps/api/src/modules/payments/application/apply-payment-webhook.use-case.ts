import { Inject, Injectable, Logger } from '@nestjs/common';
import { CLOCK, type Clock } from '../../../infrastructure/clock/clock.module.js';
import { PAYMENT_GATEWAY, type PaymentGateway } from './payment-gateway.port.js';
import { PAYMENT_REPOSITORY, type PaymentRepository } from './payment.repository.port.js';
import { PayOrder } from './pay-order.use-case.js';

export type ApplyWebhookResult = 'INVALID_SIGNATURE' | 'DUPLICATE' | 'UNKNOWN_PAYMENT' | 'APPLIED' | 'IGNORED';

export const WEBHOOK_ACTOR = 'payment-webhook';

/**
 * Step 13 of docs/flujo.md: the provider confirms what happened to a payment (D-103). It wins over what the
 * browser said, and it settles what our own calls left unknown (a timeout while authorizing leaves the payment
 * PENDING; the webhook says AUTHORIZED or FAILED).
 *
 * Providers deliver at least once and out of order: a repeated event changes nothing, and a stale one (e.g.
 * AUTHORIZED for a payment already CAPTURED) is ignored because the payment state machine does not allow it.
 */
@Injectable()
export class ApplyPaymentWebhook {
  private readonly log = new Logger('ApplyPaymentWebhook');

  constructor(
    @Inject(PAYMENT_REPOSITORY) private readonly payments: PaymentRepository,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway,
    private readonly payOrder: PayOrder,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async execute(headers: Readonly<Record<string, string | string[] | undefined>>, rawBody: Buffer): Promise<ApplyWebhookResult> {
    const event = this.gateway.parseWebhook(headers, rawBody);
    if (!event) return 'INVALID_SIGNATURE';
    const provider = this.gateway.provider;
    if (await this.payments.isWebhookProcessed(provider, event.eventId)) return 'DUPLICATE';

    // Our payment row exists before the provider is ever called, so an unknown id is not ours
    // (another environment on the same provider account, for example). Acknowledged so it is not resent.
    const tenantId = await this.payments.findTenantOfPayment(event.paymentId);
    const payment = tenantId ? await this.payments.findPayment(tenantId, event.paymentId) : null;
    if (!tenantId || !payment || (payment.providerPaymentId && payment.providerPaymentId !== event.providerPaymentId)) {
      this.log.warn(`webhook ${event.eventId} for unknown payment ${event.paymentId}`);
      await this.payments.markWebhookProcessed(provider, event, this.clock.now());
      return 'UNKNOWN_PAYMENT';
    }

    let applied = true;
    if (payment.status === 'PENDING' && event.status === 'AUTHORIZED') {
      await this.payOrder.authorizeAndQueue(tenantId, payment.orderId, payment.id, event.providerPaymentId, WEBHOOK_ACTOR);
    } else if (payment.status === 'PENDING' && event.status === 'FAILED') {
      await this.payments.markFailed(tenantId, payment.id, event.failureCode ?? 'DECLINED');
    } else if (payment.status === 'AUTHORIZED' && (event.status === 'CAPTURED' || event.status === 'VOIDED')) {
      await this.payments.recordSettled(tenantId, payment.id, event.status, this.clock.now());
    } else {
      applied = false;
    }
    // Marked only after acting: if we crash in between, the provider resends and the action runs again.
    // Every action above is idempotent, so that is safe.
    await this.payments.markWebhookProcessed(provider, event, this.clock.now());
    return applied ? 'APPLIED' : 'IGNORED';
  }
}
