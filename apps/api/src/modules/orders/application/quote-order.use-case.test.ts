import { cents, NO_TAX } from '@selfprint/domain';
import { describe, expect, it } from 'vitest';
import type { Env } from '../../../config/env.js';
import type { OrderRepository, QuoteContext } from './order.repository.port.js';
import { QuoteOrder } from './quote-order.use-case.js';

/**
 * Unit test with an in-memory fake instead of Prisma: possible because the use case
 * depends on the OrderRepository port, not on the database (D-049).
 */
function fakeRepo(ctx: QuoteContext, saveSucceeds: boolean): OrderRepository {
  return {
    create: async () => ({ ok: true, id: 'x' }),
    findAccessHash: async () => null,
    findView: async () => null,
    loadQuoteContext: async () => ctx,
    saveQuote: async () => saveSucceeds,
  };
}

const ctx: QuoteContext = {
  status: 'READY',
  version: 4,
  pageCount: 3,
  priceList: { perImpression: { LETTER: { BW: cents(10) } }, minimumOrder: cents(0) },
  limits: { maxPages: 200, maxCopies: 50 },
  county: 'Miami-Dade',
  feeBps: 500,
};

const useCase = (repo: OrderRepository) =>
  new QuoteOrder(repo, { forCounty: () => NO_TAX }, { now: () => new Date(0) }, { QUOTE_TTL_MINUTES: 15 } as Env);

const options = { paperSize: 'LETTER', colorMode: 'BW', duplex: false, copies: 1 } as const;

describe('QuoteOrder', () => {
  it('reports a concurrent update when the optimistic lock fails', async () => {
    const result = await useCase(fakeRepo(ctx, false)).execute({ tenantId: 't', orderId: 'o', options });
    expect(result).toEqual({ ok: false, reason: 'CONCURRENT_UPDATE' });
  });

  it('refuses to quote an order whose file is still being processed', async () => {
    await expect(
      useCase(fakeRepo({ ...ctx, status: 'PROCESSING' }, true)).execute({ tenantId: 't', orderId: 'o', options }),
    ).rejects.toMatchObject({ code: 'INVALID_ORDER_TRANSITION' });
  });
});
