import { Inject, Injectable, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { ENV, type Env } from '../../../config/env.js';
import { PeriodicTask } from '../../../infrastructure/scheduling/periodic-task.js';
import { ExpireAbandonedOrders } from '../../orders/application/expire-abandoned-orders.use-case.js';
import { PurgeWebhookEvents, ResolvePendingPayments } from '../../payments/application/resolve-pending-payments.use-case.js';
import { AttentionReport } from '../application/attention-report.use-case.js';

/**
 * Starts every sweep of block 5 inside the API process (D-105, D-110):
 * - every SWEEP_INTERVAL_SECONDS (1 min): abandoned orders (D-106) and PENDING payments (D-107);
 * - every HOUSEKEEPING_INTERVAL_SECONDS (1 h): attention report (D-108) and old webhook events (D-109).
 * Each sweep is safe to run on several API instances at once.
 */
@Injectable()
export class SweepScheduler implements OnApplicationBootstrap, OnModuleDestroy {
  readonly frequent: PeriodicTask;
  readonly housekeeping: PeriodicTask;

  constructor(
    abandoned: ExpireAbandonedOrders,
    pending: ResolvePendingPayments,
    report: AttentionReport,
    purge: PurgeWebhookEvents,
    @Inject(ENV) env: Env,
  ) {
    this.frequent = new PeriodicTask('Sweeps', env.SWEEP_INTERVAL_SECONDS * 1000, async () => {
      // Payments first: a payment resolved now frees its order for the abandoned-orders sweep.
      await pending.runOnce();
      await abandoned.run();
    });
    this.housekeeping = new PeriodicTask('Housekeeping', env.HOUSEKEEPING_INTERVAL_SECONDS * 1000, async () => {
      await report.run();
      await purge.run();
    });
  }

  onApplicationBootstrap(): void {
    this.frequent.start();
    this.housekeeping.start();
  }

  onModuleDestroy(): void {
    this.frequent.stop();
    this.housekeeping.stop();
  }
}
