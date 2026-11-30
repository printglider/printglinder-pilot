import { DomainError } from '../shared/domain-error.ts';
import type { Cents } from '../shared/money.ts';
import type { ColorMode, PaperSize } from './print-options.ts';

/**
 * Price per printed side, set by each shop for each printer.
 * A missing combination means the printer does not offer it (e.g. no TABLOID tray).
 */
export interface PriceList {
  readonly perImpression: Partial<Record<PaperSize, Partial<Record<ColorMode, Cents>>>>;
  /** Orders below this amount are charged this amount. Protects the shop from card fees on tiny orders. */
  readonly minimumOrder: Cents;
}

export function unitPriceFor(list: PriceList, paperSize: PaperSize, colorMode: ColorMode): Cents {
  const price = list.perImpression[paperSize]?.[colorMode];
  if (price === undefined) {
    throw new DomainError('PRICE_NOT_CONFIGURED', `No price for ${paperSize} ${colorMode}`);
  }
  return price;
}
