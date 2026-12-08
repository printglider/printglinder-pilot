import type { ColorMode, PaperSize, PrinterStatus } from '@selfprint/db';

/** What the checkout needs to know about a printer. Plain data, no Prisma types leak out. */
export interface CheckoutPrinterRecord {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
  readonly status: PrinterStatus;
  /** It has a connector and an IPP address: something can actually print it (D-134). */
  readonly linked: boolean;
  readonly qrVersion: number;
  readonly minimumOrderCents: number;
  readonly maxPages: number;
  readonly maxCopies: number;
  readonly tenantActive: boolean;
  readonly shopName: string;
  readonly locationName: string;
  readonly city: string;
  readonly prices: readonly { paperSize: PaperSize; colorMode: ColorMode; perImpressionCents: number }[];
}

/**
 * Port (clean architecture): the use case depends on this interface, not on Prisma.
 * The Prisma implementation lives in ../infrastructure.
 */
export interface PrinterCatalog {
  findForCheckout(tenantId: string, printerId: string): Promise<CheckoutPrinterRecord | null>;
}

export const PRINTER_CATALOG = Symbol('PRINTER_CATALOG');
