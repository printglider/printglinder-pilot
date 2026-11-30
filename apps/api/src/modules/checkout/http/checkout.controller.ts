import { Controller, Get, Header, HttpStatus, NotFoundException, Param } from '@nestjs/common';
import { GetCheckoutPrinter, type CheckoutPrinter } from '../application/get-checkout-printer.use-case.js';

/** Response body. Kept separate from the use-case type so the API contract changes only on purpose. */
interface CheckoutPrinterResponse {
  printer: { id: string; name: string; status: string; acceptingOrders: boolean };
  shop: { name: string; location: string; city: string };
  pricing: {
    minimumOrderCents: number;
    perImpressionCents: { paperSize: string; colorMode: string; cents: number }[];
  };
  limits: { maxPages: number; maxCopies: number };
}

@Controller('q')
export class CheckoutController {
  constructor(private readonly getCheckoutPrinter: GetCheckoutPrinter) {}

  /** First call of the customer flow: the page opened by scanning the printer's QR. */
  @Get(':token')
  @Header('Cache-Control', 'no-store')
  async getPrinter(@Param('token') token: string): Promise<CheckoutPrinterResponse> {
    const result = await this.getCheckoutPrinter.execute(token);
    if (!result.ok) {
      throw new NotFoundException({ statusCode: HttpStatus.NOT_FOUND, code: result.reason });
    }
    return toResponse(result.printer);
  }
}

function toResponse(p: CheckoutPrinter): CheckoutPrinterResponse {
  return {
    printer: { id: p.printerId, name: p.printerName, status: p.status, acceptingOrders: p.acceptingOrders },
    shop: { name: p.shopName, location: p.locationName, city: p.city },
    pricing: {
      minimumOrderCents: p.priceList.minimumOrder,
      perImpressionCents: Object.entries(p.priceList.perImpression).flatMap(([paperSize, byColor]) =>
        Object.entries(byColor ?? {}).map(([colorMode, value]) => ({ paperSize, colorMode, cents: value })),
      ),
    },
    limits: p.limits,
  };
}
