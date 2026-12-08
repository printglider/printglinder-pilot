import { Inject, Injectable, Logger } from '@nestjs/common';
import type { OrderStatus } from '@selfprint/domain';
import { CLOCK, type Clock } from '../../../infrastructure/clock/clock.module.js';
import { DispatchPrintJob, type DispatchRefusal } from '../../agents/application/dispatch-print-job.use-case.js';
import { PAYMENT_GATEWAY, PaymentProviderUnavailableError, type PaymentGateway } from './payment-gateway.port.js';
import { PAYMENT_REPOSITORY, type PaymentRecord, type PaymentRepository } from './payment.repository.port.js';

export type PayOrderResult =
  /** Card authorized and order sent to the printer (pay = print). */
  | { readonly ok: true; readonly orderStatus: OrderStatus }
  | { readonly ok: false; readonly reason: 'ORDER_NOT_FOUND' }
  /** 409: the order cannot be paid now. */
  | { readonly ok: false; readonly reason: Exclude<DispatchRefusal, 'ORDER_NOT_FOUND'> | 'PAYMENT_IN_PROGRESS' | 'ORDER_CHANGED' }
  /** 422: the provider said no. The order stays QUOTED: the customer can try another card (new key). */
  | { readonly ok: false; readonly reason: 'PAYMENT_DECLINED'; readonly declineCode: string }
  /** 503: unknown outcome. The payment stays PENDING; retrying with the same key resumes it. */
  | { readonly ok: false; readonly reason: 'PAYMENT_PROVIDER_UNAVAILABLE' };

/** Who appears in the order history when a payment queues the order. */
export const CUSTOMER_PAYMENT_ACTOR = 'customer-payment';

/**
 * Steps 10-15 of docs/flujo.md: authorize the card and, in the same transaction that records it, send the order
 * to the printer (pay = print, D-093, D-102).
 *
 * Safe to retry (D-100): the checkout sends an Idempotency-Key per attempt. The same key always lands on the same
 * payment row, and that row's id is the idempotency key sent to the provider, so a retry after a timeout can
 * neither create a second payment nor a second authorization.
 */
@Injectable()
export class PayOrder {
  private readonly log = new Logger('PayOrder');

  constructor(
    @Inject(PAYMENT_REPOSITORY) private readonly payments: PaymentRepository,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway,
    private readonly dispatch: DispatchPrintJob,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async execute(input: { tenantId: string; orderId: string; requestKey: string; sourceToken: string }): Promise<PayOrderResult> {
    const ctx = await this.payments.loadPayContext(input.tenantId, input.orderId, input.requestKey);
    if (!ctx.order) return { ok: false, reason: 'ORDER_NOT_FOUND' };

    let payment = ctx.existing;
    if (payment && payment.status !== 'PENDING') return this.replay(payment, ctx.order.status);

    if (!payment) {
      // Checked BEFORE touching the card: never authorize an order that cannot print.
      const precheck = await this.dispatch.plan(input);
      if (!precheck.ok) return { ok: false, reason: precheck.reason };
      const { totalCents, platformFeeCents } = ctx.order;
      if (totalCents === null || platformFeeCents === null) return { ok: false, reason: 'INVALID_ORDER_STATE' };

      const started = await this.payments.start({
        tenantId: input.tenantId,
        orderId: input.orderId,
        requestKey: input.requestKey,
        provider: this.gateway.provider,
        amountCents: totalCents,
        platformFeeCents,
      });
      if (!started.ok) return { ok: false, reason: started.reason };
      payment = started.payment;
      if (payment.status !== 'PENDING') return this.replay(payment, ctx.order.status);
    }

    let result;
    try {
      result = await this.gateway.authorize({
        idempotencyKey: payment.id,
        sourceToken: input.sourceToken,
        amountCents: payment.amountCents,
        appFeeCents: payment.platformFeeCents,
        merchantId: ctx.order.merchantId,
        referenceId: payment.id,
      });
    } catch (error) {
      if (error instanceof PaymentProviderUnavailableError) {
        this.log.warn(`provider unavailable authorizing payment ${payment.id}: ${error.message}`);
        return { ok: false, reason: 'PAYMENT_PROVIDER_UNAVAILABLE' };
      }
      throw error;
    }

    if (result.outcome === 'DECLINED') {
      await this.payments.markFailed(input.tenantId, payment.id, result.code);
      return { ok: false, reason: 'PAYMENT_DECLINED', declineCode: result.code };
    }

    const outcome = await this.authorizeAndQueue(input.tenantId, input.orderId, payment.id, result.providerPaymentId, CUSTOMER_PAYMENT_ACTOR);
    if (outcome === 'QUEUED') return { ok: true, orderStatus: 'QUEUED' };
    if (outcome === 'VOID_PENDING') return { ok: false, reason: 'ORDER_CHANGED' };
    // NOT_PENDING: a webhook or a parallel retry recorded the outcome first. Answer what is there now.
    const now = await this.payments.findPayment(input.tenantId, payment.id);
    const order = await this.payments.loadPayContext(input.tenantId, input.orderId, input.requestKey);
    return now ? this.replay(now, order.order?.status ?? 'QUEUED') : { ok: false, reason: 'ORDER_NOT_FOUND' };
  }

  /**
   * Records an authorization and queues the order, re-checking it first: the order may have changed while the
   * card was being authorized (quote expired, printer disabled). Also used by the webhook (D-103).
   */
  async authorizeAndQueue(tenantId: string, orderId: string, paymentId: string, providerPaymentId: string, actor: string) {
    const planned = await this.dispatch.plan({ tenantId, orderId });
    const outcome = await this.payments.authorizeAndQueue({
      tenantId,
      paymentId,
      providerPaymentId,
      plan: planned.ok ? planned.plan : null,
      actor,
      now: this.clock.now(),
    });
    if (outcome === 'QUEUED' && planned.ok) this.dispatch.notify(planned.plan);
    if (outcome === 'VOID_PENDING') {
      this.log.warn(`payment ${paymentId} authorized but order ${orderId} could not be queued; void queued`);
    }
    return outcome;
  }

  /** The answer for a key that was already used: the same outcome as the first time. */
  private replay(payment: PaymentRecord, orderStatus: OrderStatus): PayOrderResult {
    switch (payment.status) {
      case 'FAILED':
        return { ok: false, reason: 'PAYMENT_DECLINED', declineCode: payment.failureCode ?? 'DECLINED' };
      case 'PENDING':
        return { ok: false, reason: 'PAYMENT_PROVIDER_UNAVAILABLE' };
      case 'VOIDED':
        return { ok: false, reason: 'ORDER_CHANGED' };
      default:
        // AUTHORIZED, CAPTURED, refunded: it was paid; the order moved on from there.
        return orderStatus === 'QUOTED' ? { ok: false, reason: 'ORDER_CHANGED' } : { ok: true, orderStatus };
    }
  }
}
