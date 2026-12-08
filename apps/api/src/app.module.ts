import { Module } from '@nestjs/common';
import { ConfigModule } from './config/config.module.js';
import { DatabaseModule } from './infrastructure/database/database.module.js';
import { ClockModule } from './infrastructure/clock/clock.module.js';
import { QrModule } from './infrastructure/security/qr.module.js';
import { StorageModule } from './infrastructure/storage/storage.module.js';
import { CheckoutModule } from './modules/checkout/checkout.module.js';
import { OrdersModule } from './modules/orders/orders.module.js';
import { AgentsModule } from './modules/agents/agents.module.js';
import { PaymentsModule } from './modules/payments/payments.module.js';
import { SweepsModule } from './modules/sweeps/sweeps.module.js';
import { AdminModule } from './modules/admin/admin.module.js';
import { HealthController } from './health.controller.js';

@Module({
  imports: [ConfigModule, DatabaseModule, ClockModule, QrModule, StorageModule, CheckoutModule, OrdersModule, AgentsModule, PaymentsModule, SweepsModule, AdminModule],
  controllers: [HealthController],
})
export class AppModule {}
