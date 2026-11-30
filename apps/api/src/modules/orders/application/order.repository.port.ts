import type { OrderStatus, PriceList, PrintLimits, PrintOptions, Quote } from '@selfprint/domain';

/** The quote frozen on the order. `sheets` is not stored (informative only, D-012). */
export type StoredQuote = Omit<Quote, 'sheets'> & { readonly expiresAt: Date };

/** Read model returned to the customer. */
export interface OrderView {
  readonly id: string;
  readonly shortCode: string;
  readonly status: OrderStatus;
  readonly printer: { readonly id: string; readonly name: string };
  readonly document: { readonly filename: string; readonly pageCount: number | null } | null;
  readonly options: PrintOptions | null;
  readonly quote: StoredQuote | null;
}

/** Everything the quote use case needs, loaded in one go. */
export interface QuoteContext {
  readonly status: OrderStatus;
  readonly version: number;
  /** Null until the doc-worker has counted the pages of a clean document. */
  readonly pageCount: number | null;
  readonly priceList: PriceList;
  readonly limits: PrintLimits;
  readonly county: string;
  readonly feeBps: number;
}

export interface QuoteSnapshot {
  readonly options: PrintOptions;
  readonly quote: Quote;
  readonly feeBps: number;
  readonly platformFeeCents: number;
  readonly expiresAt: Date;
}

export type CreateOrderResult = { readonly ok: true; readonly id: string } | { readonly ok: false; readonly reason: 'SHORT_CODE_TAKEN' };

/**
 * Port for order persistence. Every method runs inside the tenant's RLS scope.
 * Writes that change status take the version read earlier (optimistic lock, D-032)
 * and return false if someone else changed the order in between.
 */
export interface OrderRepository {
  create(input: {
    id: string;
    tenantId: string;
    printerId: string;
    shortCode: string;
    accessTokenHash: string;
  }): Promise<CreateOrderResult>;

  findAccessHash(tenantId: string, orderId: string): Promise<string | null>;

  findView(tenantId: string, orderId: string): Promise<OrderView | null>;

  loadQuoteContext(tenantId: string, orderId: string): Promise<QuoteContext | null>;

  saveQuote(input: {
    tenantId: string;
    orderId: string;
    expectedVersion: number;
    from: OrderStatus;
    snapshot: QuoteSnapshot;
  }): Promise<boolean>;
}

export const ORDER_REPOSITORY = Symbol('ORDER_REPOSITORY');
