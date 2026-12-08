import { Controller, Get, Header, NotFoundException, Param } from '@nestjs/common';
import type { CheckoutPrinterResponse } from '@selfprint/api-contract';
import { COLOR_MODES, PAPER_SIZES } from '@selfprint/domain';
import { GetCheckoutPrinter, type CheckoutPrinter } from '../application/get-checkout-printer.use-case.js';

@Controller('q')
export class CheckoutController {
  constructor(private readonly getCheckoutPrinter: GetCheckoutPrinter) {}

  /** First call of the customer flow: the page opened by scanning the printer's QR. */
  @Get(':token')
  @Header('Cache-Control', 'no-store')
  async getPrinter(@Param('token') token: string): Promise<CheckoutPrinterResponse> {
    const result = await this.getCheckoutPrinter.execute(token);
    if (!result.ok) throw new NotFoundException({ code: result.reason });
    return toResponse(result.printer);
  }
}

/** The use case's type is not the contract: @selfprint/api-contract is, so it changes only on purpose (D-053, D-122). */
function toResponse(p: CheckoutPrinter): CheckoutPrinterResponse {
  return {
    printer: { id: p.printerId, name: p.printerName, status: p.status, acceptingOrders: p.acceptingOrders },
    shop: { name: p.shopName, location: p.locationName, city: p.city },
    pricing: {
      minimumOrderCents: p.priceList.minimumOrder,
      // Only the combinations the printer offers, in the domain's order (paper size, then color).
      perImpressionCents: PAPER_SIZES.flatMap((paperSize) =>
        COLOR_MODES.flatMap((colorMode) => {
          const cents = p.priceList.perImpression[paperSize]?.[colorMode];
          return cents === undefined ? [] : [{ paperSize, colorMode, cents }];
        }),
      ),
    },
    limits: { maxPages: p.limits.maxPages, maxCopies: p.limits.maxCopies },
  };
}
