import { Inject, Injectable } from '@nestjs/common';
import { DOCUMENT_STORAGE, type DocumentStorage } from '../application/document-storage.port.js';
import type { OrderView } from '../application/order.repository.port.js';

/** Public contract of an order for the customer. No fee, keys or internal fields. */
export interface OrderResponse {
  id: string;
  shortCode: string;
  status: string;
  printer: { id: string; name: string };
  document: {
    filename: string;
    /** AWAITING_UPLOAD | PROCESSING | CLEAN | REJECTED */
    stage: string;
    pageCount: number | null;
    /** Set when REJECTED: UNSUPPORTED_TYPE, TOO_MANY_PAGES, ENCRYPTED... */
    rejectReason: string | null;
    /** Preview images of the sanitized file (first pages), fresh short-lived URLs on every response. */
    previews: { page: number; url: string }[];
  } | null;
  options: { paperSize: string; colorMode: string; duplex: boolean; copies: number } | null;
  quote: {
    impressions: number;
    unitPriceCents: number;
    printSubtotalCents: number;
    minimumAdjustmentCents: number;
    subtotalCents: number;
    taxCents: number;
    totalCents: number;
    expiresAt: string;
  } | null;
  /**
   * Latest payment attempt (D-104): PENDING (outcome unknown, retry with the same key), AUTHORIZED (held),
   * CAPTURED (charged), VOIDED (released, nothing charged), FAILED (declined; `failureCode` says why).
   */
  payment: { status: string; failureCode: string | null } | null;
}

/** Turns the read model into the HTTP response, signing preview URLs on the way out (D-086). */
@Injectable()
export class OrderPresenter {
  constructor(@Inject(DOCUMENT_STORAGE) private readonly storage: DocumentStorage) {}

  async present(tenantId: string, o: OrderView): Promise<OrderResponse> {
    const d = o.document;
    const urls = d && d.previewCount > 0 ? await this.storage.previewUrls(tenantId, o.id, d.previewCount) : [];
    return {
      id: o.id,
      shortCode: o.shortCode,
      status: o.status,
      printer: o.printer,
      document: d && {
        filename: d.filename,
        stage: d.stage,
        pageCount: d.pageCount,
        rejectReason: d.rejectReason,
        previews: urls.map((url, i) => ({ page: i + 1, url })),
      },
      options: o.options,
      quote: o.quote && {
        impressions: o.quote.impressions,
        unitPriceCents: o.quote.unitPrice,
        printSubtotalCents: o.quote.printSubtotal,
        minimumAdjustmentCents: o.quote.minimumAdjustment,
        subtotalCents: o.quote.subtotal,
        taxCents: o.quote.tax,
        totalCents: o.quote.total,
        expiresAt: o.quote.expiresAt.toISOString(),
      },
      payment: o.payment,
    };
  }
}
