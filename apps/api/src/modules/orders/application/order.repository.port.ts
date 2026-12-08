import type { OrderStatus, PaymentStatus, PriceList, PrintLimits, PrintOptions, Quote } from '@selfprint/domain';

/** The quote frozen on the order. `sheets` is not stored (informative only, D-012). */
export type StoredQuote = Omit<Quote, 'sheets'> & { readonly expiresAt: Date };

/**
 * Where the customer's file is in its life (D-081):
 * AWAITING_UPLOAD (form issued, not confirmed) -> PROCESSING (doc-worker) -> CLEAN | REJECTED.
 */
export type DocumentStage = 'AWAITING_UPLOAD' | 'PROCESSING' | 'CLEAN' | 'REJECTED';

export interface DocumentView {
  readonly filename: string;
  readonly stage: DocumentStage;
  /** Null until CLEAN. */
  readonly pageCount: number | null;
  /** One of DOCUMENT_REJECT_REASONS when REJECTED. */
  readonly rejectReason: string | null;
  /** Number of preview images written by the doc-worker; 0 until CLEAN. */
  readonly previewCount: number;
}

/** Read model returned to the customer. */
export interface OrderView {
  readonly id: string;
  readonly shortCode: string;
  readonly status: OrderStatus;
  readonly printer: { readonly id: string; readonly name: string };
  readonly document: DocumentView | null;
  readonly options: PrintOptions | null;
  readonly quote: StoredQuote | null;
  /** Latest payment attempt, if any (D-104). */
  readonly payment: { readonly status: PaymentStatus; readonly failureCode: string | null } | null;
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
