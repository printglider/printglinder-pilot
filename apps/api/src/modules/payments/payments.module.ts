import { Module } from '@nestjs/common';
import { ENV, type Env } from '../../config/env.js';
import { AgentsModule } from '../agents/agents.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { ApplyPaymentWebhook } from './application/apply-payment-webhook.use-case.js';
import { PayOrder } from './application/pay-order.use-case.js';
import { PAYMENT_GATEWAY, type PaymentGateway } from './application/payment-gateway.port.js';
import { PAYMENT_REPOSITORY } from './application/payment.repository.port.js';
import { SettlePayments } from './application/settle-payments.use-case.js';
import { PurgeWebhookEvents, ResolvePendingPayments } from './application/resolve-pending-payments.use-case.js';
import { PaymentWebhooksController } from './http/payment-webhooks.controller.js';
import { PaymentsController } from './http/payments.controller.js';
import { FakePaymentGateway } from './infrastructure/fake-payment-gateway.js';
import { PrismaPaymentRepository } from './infrastructure/prisma-payment.repository.js';
import { SettlementRelay } from './infrastructure/settlement-relay.js';

/**
 * Payments (block 4): authorize -> queue the order -> capture or void from the outbox.
 * Decisions: docs/decisiones/pagos.md (D-099 to D-104) and barridos.md (D-107, D-109).
 */
@Module({
  imports: [OrdersModule, AgentsModule], // OrderAccessGuard; DispatchPrintJob (pay = print)
  controllers: [PaymentsController, PaymentWebhooksController],
  providers: [
    PayOrder,
    ApplyPaymentWebhook,
    SettlePayments,
    SettlementRelay,
    ResolvePendingPayments,
    PurgeWebhookEvents,
    { provide: PAYMENT_REPOSITORY, useClass: PrismaPaymentRepository },
    {
      provide: PAYMENT_GATEWAY,
      inject: [ENV],
      // Square or Stripe join here once chosen (D-099); env.ts refuses "fake" in production.
      useFactory: (env: Env): PaymentGateway => new FakePaymentGateway(env.FAKE_PAYMENTS_WEBHOOK_SECRET),
    },
  ],
  // Run by the sweeps module (D-105).
  exports: [ResolvePendingPayments, PurgeWebhookEvents],
})
export class PaymentsModule {}
