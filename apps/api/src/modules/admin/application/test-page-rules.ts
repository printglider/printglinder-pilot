import type { ColorMode, PaperSize } from '@selfprint/domain';
import { isLinked } from './setup-rules.js';

/** Why a test page cannot be printed now (D-149). The same reasons a customer could not order. */
export type TestPageRefusal = 'PRINTER_NOT_ACCEPTING_ORDERS' | 'PRICE_NOT_CONFIGURED';

/** What the rule reads of a printer of the admin. */
export interface TestPagePrinter {
  readonly enabled: boolean;
  readonly agentId: string | null;
  readonly ippUri: string | null;
  readonly status: 'ONLINE' | 'OFFLINE' | 'ERROR';
  readonly prices: readonly { readonly paperSize: PaperSize; readonly colorMode: ColorMode }[];
}

/**
 * A test page travels the way a customer's order does, so it needs what an order needs (D-149):
 * - the printer is enabled, linked (a connector and a device address) and ONLINE, that is, its connector reported it
 *   ready and without errors. The same rule as `acceptingOrders` in the checkout (D-134), plus `enabled`;
 * - the shop has a price for the paper and color chosen: the page tests what customers can buy. It is free; the price
 *   only shows that the setup is complete.
 * The shop's own status does not count: a shop still setting up must be able to test its printer before it opens.
 */
export function testPageRefusal(
  printer: TestPagePrinter,
  choice: { readonly paperSize: PaperSize; readonly colorMode: ColorMode },
): TestPageRefusal | null {
  if (!printer.enabled || !isLinked(printer) || printer.status !== 'ONLINE') return 'PRINTER_NOT_ACCEPTING_ORDERS';
  const priced = printer.prices.some((p) => p.paperSize === choice.paperSize && p.colorMode === choice.colorMode);
  return priced ? null : 'PRICE_NOT_CONFIGURED';
}
