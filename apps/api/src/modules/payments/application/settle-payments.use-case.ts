import { Inject, Injectable, Logger } from '@nestjs/common';
import { CLOCK, type Clock } from '../../../infrastructure/clock/clock.module.js';
import { PAYMENT_GATEWAY, type PaymentGateway } from './payment-gateway.port.js';
import { PAYMENT_REPOSITORY, type PaymentRepository, type SettlementCommand } from './payment.repository.port.js';

/** After this many failed tries a command stays in the outbox, unpublished, for a person (alert: block 5). */
export const MAX_SETTLEMENT_ATTEMPTS = 12;
const BATCH = 10;
/** How long a claimed command is reserved for the instance that took it. Longer than any provider call. */
const LEASE_MS = 60_000;
const FIRST_RETRY_MS = 5_000;
const MAX_RETRY_MS = 60 * 60_000;

/** 5 s, 10 s, 20 s... capped at 1 h. With 12 attempts the last one is ~2.5 h after the first. */
export function retryDelayMs(attempts: number): number {
  return Math.min(FIRST_RETRY_MS * 2 ** Math.max(0, attempts - 1), MAX_RETRY_MS);
}

/**
 * Step 20 of docs/flujo.md: capture or void what the outbox says (D-101).
 * The command was written in the same transaction as the order change that caused it, so it cannot be lost;
 * this relay executes it, at least once. The provider's idempotency key (the outbox id) makes "at least once"
 * charge only once.
 */
@Injectable()
export class SettlePayments {
  private readonly log = new Logger('SettlePayments');

  constructor(
    @Inject(PAYMENT_REPOSITORY) private readonly payments: PaymentRepository,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** One pass: returns how many commands it took. */
  async runOnce(): Promise<number> {
    const now = this.clock.now();
    const commands = await this.payments.claimSettlements({
      now,
      limit: BATCH,
      leaseUntil: new Date(now.getTime() + LEASE_MS),
      maxAttempts: MAX_SETTLEMENT_ATTEMPTS,
    });
    for (const command of commands) await this.settle(command);
    return commands.length;
  }

  private async settle(command: SettlementCommand): Promise<void> {
    const payment = await this.payments.findPayment(command.tenantId, command.paymentId);
    // Already settled (by a webhook, or by a previous try whose bookkeeping was lost): nothing to do.
    if (!payment || payment.status !== 'AUTHORIZED' || !payment.providerPaymentId) {
      await this.payments.dropSettlement(command, this.clock.now());
      return;
    }
    const request = { providerPaymentId: payment.providerPaymentId, idempotencyKey: command.outboxId };
    try {
      if (command.action === 'CAPTURE') await this.gateway.capture(request);
      else await this.gateway.void(request);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (command.attempts >= MAX_SETTLEMENT_ATTEMPTS) {
        // Left in the outbox: a person must look at it. The alert comes with block 5.
        this.log.error(`gave up on ${command.action} of payment ${command.paymentId} after ${command.attempts} tries: ${message}`);
        return;
      }
      this.log.warn(`${command.action} of payment ${command.paymentId} failed (try ${command.attempts}): ${message}`);
      await this.payments.retrySettlementAt(command, new Date(this.clock.now().getTime() + retryDelayMs(command.attempts)));
      return;
    }
    await this.payments.completeSettlement(command, this.clock.now());
  }
}
