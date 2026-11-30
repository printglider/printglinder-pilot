import { Module } from '@nestjs/common';
import { CheckoutModule } from '../checkout/checkout.module.js';
import { CreateOrder } from './application/create-order.use-case.js';
import { AuthorizeOrderAccess, GetOrder } from './application/get-order.use-case.js';
import { ORDER_REPOSITORY } from './application/order.repository.port.js';
import { QuoteOrder } from './application/quote-order.use-case.js';
import { TAX_POLICY_RESOLVER } from './application/tax.port.js';
import { OrderAccessGuard } from './http/order-access.guard.js';
import { OrdersController } from './http/orders.controller.js';
import { PlaceholderTaxResolver } from './infrastructure/placeholder-tax.resolver.js';
import { PrismaOrderRepository } from './infrastructure/prisma-order.repository.js';

@Module({
  imports: [CheckoutModule], // reuses GetCheckoutPrinter to validate the QR when creating an order
  controllers: [OrdersController],
  providers: [
    CreateOrder,
    GetOrder,
    QuoteOrder,
    AuthorizeOrderAccess,
    OrderAccessGuard,
    { provide: ORDER_REPOSITORY, useClass: PrismaOrderRepository },
    { provide: TAX_POLICY_RESOLVER, useClass: PlaceholderTaxResolver },
  ],
})
export class OrdersModule {}
