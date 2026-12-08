import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { ENV, type Env } from '../../../config/env.js';
import { SettlePayments } from '../application/settle-payments.use-case.js';

/**
 * Runs SettlePayments every PAYMENT_RELAY_INTERVAL_SECONDS inside the API process (D-101).
 * Several API instances can run it at once: claiming uses SKIP LOCKED and a lease.
 * Block 5 may move it to pg-boss or a worker; the use case does not change.
 */
@Injectable()
export class SettlementRelay implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('SettlementRelay');
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly settle: SettlePayments,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.tick(), this.env.PAYMENT_RELAY_INTERVAL_SECONDS * 1000);
    this.timer.unref(); // never keeps the process alive on shutdown
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One pass, never two at once in this process. Public so tests drive it instead of waiting. */
  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      // Drain: keep going while full batches come back.
      while ((await this.settle.runOnce()) > 0) {}
    } catch (error) {
      this.log.error(`settlement pass failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.running = false;
    }
  }
}
