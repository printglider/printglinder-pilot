import { addCents, multiplyCents, type Cents } from '../shared/money.ts';
import { unitPriceFor, type PriceList } from './price-list.ts';
import {
  DEFAULT_PRINT_LIMITS,
  impressionsFor,
  sheetsFor,
  validatePrintRequest,
  type PrintLimits,
  type PrintOptions,
} from './print-options.ts';
import type { TaxPolicy } from './tax-policy.ts';

export interface QuoteInput {
  readonly pageCount: number;
  readonly options: PrintOptions;
  readonly priceList: PriceList;
  readonly tax: TaxPolicy;
  readonly limits?: PrintLimits;
}

/** Full breakdown, so the checkout screen, the receipt and the payment use the same numbers. */
export interface Quote {
  readonly impressions: number;
  readonly sheets: number;
  readonly unitPrice: Cents;
  /** impressions x unitPrice, before the minimum is applied. */
  readonly printSubtotal: Cents;
  /** Extra added to reach the shop's minimum order. 0 when not needed. */
  readonly minimumAdjustment: Cents;
  /** What the customer pays before tax. Commission is computed on this amount. */
  readonly subtotal: Cents;
  readonly tax: Cents;
  readonly total: Cents;
}

export function quote(input: QuoteInput): Quote {
  const { pageCount, options, priceList, tax } = input;
  validatePrintRequest(pageCount, options, input.limits ?? DEFAULT_PRINT_LIMITS);

  const impressions = impressionsFor(pageCount, options);
  const unitPrice = unitPriceFor(priceList, options.paperSize, options.colorMode);
  const printSubtotal = multiplyCents(unitPrice, impressions);
  const minimumAdjustment = (
    printSubtotal < priceList.minimumOrder ? priceList.minimumOrder - printSubtotal : 0
  ) as Cents;
  const subtotal = addCents(printSubtotal, minimumAdjustment);
  const taxAmount = tax.taxFor(subtotal);

  return {
    impressions,
    sheets: sheetsFor(pageCount, options),
    unitPrice,
    printSubtotal,
    minimumAdjustment,
    subtotal,
    tax: taxAmount,
    total: addCents(subtotal, taxAmount),
  };
}
