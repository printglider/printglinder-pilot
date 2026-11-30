import { Inject, Injectable } from '@nestjs/common';
import { assertOrderTransition, bps, quote, splitFees, type PrintOptions } from '@selfprint/domain';
import { ENV, type Env } from '../../../config/env.js';
import { CLOCK, type Clock } from '../../../infrastructure/clock/clock.module.js';
import { ORDER_REPOSITORY, type OrderRepository, type OrderView } from './order.repository.port.js';
import { TAX_POLICY_RESOLVER, type TaxPolicyResolver } from './tax.port.js';

export type QuoteOrderResult =
  | { readonly ok: true; readonly order: OrderView }
  | { readonly ok: false; readonly reason: 'ORDER_NOT_FOUND' | 'CONCURRENT_UPDATE' };

/**
 * Use case: the customer chose paper, color, duplex and copies. Compute and freeze the price.
 * All price math lives in @selfprint/domain; this class only loads, orchestrates and saves.
 */
@Injectable()
export class QuoteOrder {
  constructor(
    @Inject(ORDER_REPOSITORY) private readonly orders: OrderRepository,
    @Inject(TAX_POLICY_RESOLVER) private readonly taxes: TaxPolicyResolver,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async execute(input: { tenantId: string; orderId: string; options: PrintOptions }): Promise<QuoteOrderResult> {
    const { tenantId, orderId, options } = input;
    const ctx = await this.orders.loadQuoteContext(tenantId, orderId);
    if (!ctx) return { ok: false, reason: 'ORDER_NOT_FOUND' };

    // Only READY (file validated) or QUOTED (re-quote) may be quoted. Otherwise: DomainError -> 409.
    assertOrderTransition(ctx.status, 'QUOTED');
    if (ctx.pageCount === null) {
      // READY guarantees a clean document with a page count; reaching here is a bug, not a user error.
      throw new Error(`Order ${orderId} is ${ctx.status} but has no clean document`);
    }

    // Invalid options or a size/color the printer does not offer: DomainError -> 422.
    const q = quote({
      pageCount: ctx.pageCount,
      options,
      priceList: ctx.priceList,
      limits: ctx.limits,
      tax: this.taxes.forCounty(ctx.county),
    });
    const fees = splitFees(q, bps(ctx.feeBps));
    const expiresAt = new Date(this.clock.now().getTime() + this.env.QUOTE_TTL_MINUTES * 60_000);

    const saved = await this.orders.saveQuote({
      tenantId,
      orderId,
      expectedVersion: ctx.version,
      from: ctx.status,
      snapshot: { options, quote: q, feeBps: ctx.feeBps, platformFeeCents: fees.platformFee, expiresAt },
    });
    if (!saved) return { ok: false, reason: 'CONCURRENT_UPDATE' };

    const order = await this.orders.findView(tenantId, orderId);
    return order ? { ok: true, order } : { ok: false, reason: 'ORDER_NOT_FOUND' };
  }
}
