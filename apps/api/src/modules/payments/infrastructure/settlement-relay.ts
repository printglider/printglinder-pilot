import { Inject, Injectable, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { ENV, type Env } from '../../../config/env.js';
import { PeriodicTask } from '../../../infrastructure/scheduling/periodic-task.js';
import { SettlePayments } from '../application/settle-payments.use-case.js';

/**
 * Runs SettlePayments every PAYMENT_RELAY_INTERVAL_SECONDS inside the API process (D-101).
 * Several API instances can run it at once: claiming uses SKIP LOCKED and a lease.
 */
@Injectable()
export class SettlementRelay implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly task: PeriodicTask;

  constructor(settle: SettlePayments, @Inject(ENV) env: Env) {
    this.task = new PeriodicTask('SettlementRelay', env.PAYMENT_RELAY_INTERVAL_SECONDS * 1000, async () => {
      // Drain: keep going while full batches come back.
      while ((await settle.runOnce()) > 0) {}
    });
  }

  onApplicationBootstrap(): void {
    this.task.start();
  }

  onModuleDestroy(): void {
    this.task.stop();
  }

  /** One pass, never two at once in this process. Public so tests drive it instead of waiting. */
  tick(): Promise<void> {
    return this.task.tick();
  }
}
