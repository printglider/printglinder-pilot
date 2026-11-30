import { Module } from '@nestjs/common';
import { ConfigModule } from './config/config.module.js';
import { DatabaseModule } from './infrastructure/database/database.module.js';
import { QrModule } from './infrastructure/security/qr.module.js';
import { CheckoutModule } from './modules/checkout/checkout.module.js';
import { HealthController } from './health.controller.js';

@Module({
  imports: [ConfigModule, DatabaseModule, QrModule, CheckoutModule],
  controllers: [HealthController],
})
export class AppModule {}
