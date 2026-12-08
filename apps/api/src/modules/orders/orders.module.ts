import { Module } from '@nestjs/common';
import { CheckoutModule } from '../checkout/checkout.module.js';
import { CreateOrder } from './application/create-order.use-case.js';
import { AuthorizeOrderAccess, GetOrder } from './application/get-order.use-case.js';
import { ORDER_REPOSITORY } from './application/order.repository.port.js';
import { QuoteOrder } from './application/quote-order.use-case.js';
import { CompleteDocumentUpload, RequestDocumentUpload } from './application/document-upload.use-cases.js';
import { DOCUMENT_REPOSITORY } from './application/document.repository.port.js';
import { DOCUMENT_STORAGE } from './application/document-storage.port.js';
import { OrderPresenter } from './http/order-presenter.js';
import { PrismaDocumentRepository } from './infrastructure/prisma-document.repository.js';
import { S3DocumentStorage } from './infrastructure/s3-document-storage.js';
import { TAX_POLICY_RESOLVER } from './application/tax.port.js';
import { OrderAccessGuard } from './http/order-access.guard.js';
import { OrdersController } from './http/orders.controller.js';
import { PlaceholderTaxResolver } from './infrastructure/placeholder-tax.resolver.js';
import { PrismaOrderRepository } from './infrastructure/prisma-order.repository.js';
import { ABANDONED_ORDER_REPOSITORY, ExpireAbandonedOrders } from './application/expire-abandoned-orders.use-case.js';
import { PrismaAbandonedOrders } from './infrastructure/prisma-abandoned-orders.js';

@Module({
  imports: [CheckoutModule], // reuses GetCheckoutPrinter to validate the QR when creating an order
  controllers: [OrdersController],
  providers: [
    CreateOrder,
    GetOrder,
    QuoteOrder,
    RequestDocumentUpload,
    CompleteDocumentUpload,
    OrderPresenter,
    AuthorizeOrderAccess,
    OrderAccessGuard,
    { provide: ORDER_REPOSITORY, useClass: PrismaOrderRepository },
    { provide: TAX_POLICY_RESOLVER, useClass: PlaceholderTaxResolver },
    { provide: DOCUMENT_REPOSITORY, useClass: PrismaDocumentRepository },
    { provide: DOCUMENT_STORAGE, useClass: S3DocumentStorage },
    ExpireAbandonedOrders,
    { provide: ABANDONED_ORDER_REPOSITORY, useClass: PrismaAbandonedOrders },
  ],
  // The customer's order token also protects endpoints of other modules (the payment, D-104).
  // ExpireAbandonedOrders is run by the sweeps module (D-105).
  exports: [OrderAccessGuard, AuthorizeOrderAccess, ExpireAbandonedOrders],
})
export class OrdersModule {}
