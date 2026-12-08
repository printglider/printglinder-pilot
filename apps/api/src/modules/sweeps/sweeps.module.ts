import { Module } from '@nestjs/common';
import { OrdersModule } from '../orders/orders.module.js';
import { PaymentsModule } from '../payments/payments.module.js';
import { ATTENTION_REPOSITORY, AttentionReport } from './application/attention-report.use-case.js';
import { PrismaAttentionRepository } from './infrastructure/prisma-attention.repository.js';
import { SweepScheduler } from './infrastructure/sweep-scheduler.js';

/**
 * Periodic sweeps (block 5, D-105 to D-110): each sweep's logic lives in its own module (orders, payments);
 * this module only schedules them, plus the cross-module attention report.
 * Decisions: docs/decisiones/barridos.md.
 */
@Module({
  imports: [OrdersModule, PaymentsModule],
  providers: [AttentionReport, SweepScheduler, { provide: ATTENTION_REPOSITORY, useClass: PrismaAttentionRepository }],
  // The admin shows each shop its own summary (D-114).
  exports: [AttentionReport],
})
export class SweepsModule {}
