import { Inject, Injectable } from '@nestjs/common';
import { cents, type PriceList } from '@selfprint/domain';
import { verifyQrToken, type QrKeyring } from '@selfprint/qr-token';
import { QR_KEYRING } from '../../../infrastructure/security/qr.module.js';
import { PRINTER_CATALOG, type CheckoutPrinterRecord, type PrinterCatalog } from './printer-catalog.port.js';

export interface CheckoutPrinter {
  readonly printerId: string;
  readonly tenantId: string;
  readonly printerName: string;
  readonly shopName: string;
  readonly locationName: string;
  readonly city: string;
  /** False when the printer is offline or in error: show it, but do not let the customer pay. */
  readonly acceptingOrders: boolean;
  readonly status: CheckoutPrinterRecord['status'];
  readonly priceList: PriceList;
  readonly limits: { readonly maxPages: number; readonly maxCopies: number };
}

export type GetCheckoutPrinterResult =
  | { readonly ok: true; readonly printer: CheckoutPrinter }
  | { readonly ok: false; readonly reason: 'QR_INVALID' | 'QR_REVOKED' | 'PRINTER_UNAVAILABLE' };

/** Use case: a customer scanned a printer's QR. Is it genuine, current, and can it take orders? */
@Injectable()
export class GetCheckoutPrinter {
  constructor(
    @Inject(QR_KEYRING) private readonly keyring: QrKeyring,
    @Inject(PRINTER_CATALOG) private readonly catalog: PrinterCatalog,
  ) {}

  async execute(token: string): Promise<GetCheckoutPrinterResult> {
    const verified = verifyQrToken(token, this.keyring);
    if (!verified.ok) return { ok: false, reason: 'QR_INVALID' };

    const { tenantId, printerId, qrVersion } = verified.claims;
    const record = await this.catalog.findForCheckout(tenantId, printerId);
    // Not found reads the same as a forged token: do not reveal which printers exist.
    if (!record) return { ok: false, reason: 'QR_INVALID' };
    if (record.qrVersion !== qrVersion) return { ok: false, reason: 'QR_REVOKED' };
    if (!record.enabled || !record.tenantActive) return { ok: false, reason: 'PRINTER_UNAVAILABLE' };

    return { ok: true, printer: toCheckoutPrinter(tenantId, record) };
  }
}

function toCheckoutPrinter(tenantId: string, r: CheckoutPrinterRecord): CheckoutPrinter {
  const perImpression: Record<string, Record<string, ReturnType<typeof cents>>> = {};
  for (const p of r.prices) {
    // cents() re-validates what comes from the database: a corrupt price fails loudly here.
    (perImpression[p.paperSize] ??= {})[p.colorMode] = cents(p.perImpressionCents);
  }
  return {
    printerId: r.id,
    tenantId,
    printerName: r.name,
    shopName: r.shopName,
    locationName: r.locationName,
    city: r.city,
    acceptingOrders: r.status === 'ONLINE',
    status: r.status,
    priceList: { perImpression, minimumOrder: cents(r.minimumOrderCents) },
    limits: { maxPages: r.maxPages, maxCopies: r.maxCopies },
  };
}
