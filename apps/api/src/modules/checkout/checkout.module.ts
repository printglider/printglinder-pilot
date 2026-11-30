import { Module } from '@nestjs/common';
import { GetCheckoutPrinter } from './application/get-checkout-printer.use-case.js';
import { PRINTER_CATALOG } from './application/printer-catalog.port.js';
import { CheckoutController } from './http/checkout.controller.js';
import { PrismaPrinterCatalog } from './infrastructure/prisma-printer-catalog.js';

@Module({
  controllers: [CheckoutController],
  providers: [
    GetCheckoutPrinter,
    // Bind the port to its Prisma adapter. A test can swap it with an in-memory fake.
    { provide: PRINTER_CATALOG, useClass: PrismaPrinterCatalog },
  ],
  exports: [GetCheckoutPrinter],
})
export class CheckoutModule {}
