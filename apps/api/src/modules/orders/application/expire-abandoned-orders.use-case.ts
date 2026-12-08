import { Inject, Injectable, Logger } from '@nestjs/common';
import { assertOrderTransition, type OrderStatus } from '@selfprint/domain';
import { CLOCK, type Clock } from '../../../infrastructure/clock/clock.module.js';

/** An order nobody has touched for this long is abandoned (D-106). */
export const ABANDON_AFTER_MS = 24 * 60 * 60_000;
const BATCH = 50;

/** Who appears in the order history when a sweep closes an order. */
export const SWEEP_ACTOR = 'sweep';

/**
 * Where an abandoned order ends. Only states where the customer is the one who must act next:
 * PROCESSING belongs to the doc-worker, QUEUED onwards to the printer and the shop.
 */
export const ABANDONED_OUTCOME = {
  DRAFT: 'CANCELLED', // never uploaded a file
  READY: 'CANCELLED', // file checked, never chose options
  QUOTED: 'EXPIRED', // got a price, never paid
} as const satisfies Partial<Record<OrderStatus, OrderStatus>>;

export type AbandonableStatus = keyof typeof ABANDONED_OUTCOME;

export interface AbandonedOrderCandidate {
  readonly tenantId: string;
  readonly orderId: string;
  readonly status: AbandonableStatus;
}

export interface AbandonedOrderRepository {
  /** SystemDb: orders of every shop in an abandonable state, untouched since `before`, oldest first. */
  findAbandoned(input: { before: Date; limit: number }): Promise<AbandonedOrderCandidate[]>;

  /**
   * In the tenant's scope and with the order row locked: re-checks that the order is still `from` and untouched
   * since `before`, and that no payment is PENDING (an authorization in flight decides first). Then moves it to
   * `to` with its history entry and, in the same transaction, queues the void of any authorization (D-101).
   * False if anything changed meanwhile.
   */
  close(input: { tenantId: string; orderId: string; from: AbandonableStatus; to: OrderStatus; before: Date; actor: string }): Promise<boolean>;
}

export const ABANDONED_ORDER_REPOSITORY = Symbol('ABANDONED_ORDER_REPOSITORY');

/**
 * Sweep (D-106): closes orders the customer left halfway, so they do not stay open forever.
 *
 * The 15-minute price freeze does not need a sweep: paying re-checks it (QUOTE_EXPIRED), and the customer can
 * ask for a new price on the same order. Only after a whole day without activity does the order close for good.
 */
@Injectable()
export class ExpireAbandonedOrders {
  private readonly log = new Logger('ExpireAbandonedOrders');

  constructor(
    @Inject(ABANDONED_ORDER_REPOSITORY) private readonly orders: AbandonedOrderRepository,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** One batch. A full batch that closed something means there may be more. */
  async runOnce(): Promise<{ seen: number; closed: number }> {
    const before = new Date(this.clock.now().getTime() - ABANDON_AFTER_MS);
    const candidates = await this.orders.findAbandoned({ before, limit: BATCH });
    let closed = 0;
    for (const c of candidates) {
      const to = ABANDONED_OUTCOME[c.status];
      assertOrderTransition(c.status, to);
      if (await this.orders.close({ tenantId: c.tenantId, orderId: c.orderId, from: c.status, to, before, actor: SWEEP_ACTOR })) closed++;
    }
    if (closed > 0) this.log.log(`${closed} abandoned order(s) closed`);
    return { seen: candidates.length, closed };
  }

  /** Batch after batch while they come back full and make progress (a candidate that cannot close stops the loop). */
  async run(): Promise<void> {
    for (;;) {
      const { seen, closed } = await this.runOnce();
      if (seen < BATCH || closed === 0) return;
    }
  }
}
