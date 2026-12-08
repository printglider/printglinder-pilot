import { Inject, Injectable } from '@nestjs/common';
import type { OrderResponse } from '@selfprint/api-contract';
import { isDocumentRejectReason, type DocumentRejectReason } from '@selfprint/domain';
import { DOCUMENT_STORAGE, type DocumentStorage } from '../application/document-storage.port.js';
import type { OrderView } from '../application/order.repository.port.js';

/**
 * Turns the read model into the customer's contract, OrderResponse of @selfprint/api-contract (D-122): no fee,
 * keys or internal fields, dates as ISO strings, and preview URLs signed on the way out (D-086).
 */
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
      printer: { id: o.printer.id, name: o.printer.name },
      document: d && {
        filename: d.filename,
        stage: d.stage,
        pageCount: d.pageCount,
        rejectReason: rejectReason(d.rejectReason),
        previews: urls.map((url, i) => ({ page: i + 1, url })),
      },
      options: o.options && { paperSize: o.options.paperSize, colorMode: o.options.colorMode, duplex: o.options.duplex, copies: o.options.copies },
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
      payment: o.payment && { status: o.payment.status, failureCode: o.payment.failureCode },
    };
  }
}

/**
 * documents.reject_reason is text written by the doc-worker from DOCUMENT_REJECT_REASONS. A value outside that list
 * would be a bug there: the customer sees PROCESSING_FAILED, the reason that already means "a person must look".
 */
function rejectReason(value: string | null): DocumentRejectReason | null {
  if (value === null) return null;
  return isDocumentRejectReason(value) ? value : 'PROCESSING_FAILED';
}
