import { createHash, randomUUID } from 'node:crypto';
import { startTestDatabase, type TestDatabase } from '@selfprint/db/testing';
import { cleanPdfKey } from '@selfprint/storage';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExpireAbandonedOrders, SWEEP_ACTOR } from '../src/modules/orders/application/expire-abandoned-orders.use-case.js';
import { PAYMENT_GATEWAY, PaymentProviderUnavailableError } from '../src/modules/payments/application/payment-gateway.port.js';
import {
  NOT_AUTHORIZED_CODE,
  PAYMENT_SWEEP_ACTOR,
  PurgeWebhookEvents,
  ResolvePendingPayments,
} from '../src/modules/payments/application/resolve-pending-payments.use-case.js';
import { MAX_SETTLEMENT_ATTEMPTS } from '../src/modules/payments/application/settle-payments.use-case.js';
import { FAKE_TOKENS, type FakePaymentGateway } from '../src/modules/payments/infrastructure/fake-payment-gateway.js';
import { AttentionReport } from '../src/modules/sweeps/application/attention-report.use-case.js';
import { SweepScheduler } from '../src/modules/sweeps/infrastructure/sweep-scheduler.js';
import { createTestApp, type TestApp } from './support/test-app.js';

const PLAN = '01970000-0000-7000-8000-000000000001';
const SHOP = '01970000-0000-7000-8000-00000000000a';
const LOCATION = '01970000-0000-7000-8000-00000000a001';
const AGENT = '01970000-0000-7000-8000-0000000a0001';
const PRINTER = '01970000-0000-7000-8000-0000000000a1';
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

describe('sweeps (block 5): abandoned orders, PENDING payments, attention report, old webhooks', () => {
  let database: TestDatabase;
  let t: TestApp;
  let gateway: FakePaymentGateway;
  // Real time, not a fixed date: rows written by the database (updated_at, dispatched_at) use the real clock.
  const T0 = new Date();
  let now = T0;
  const at = (ms: number) => new Date(T0.getTime() + ms);

  beforeAll(async () => {
    database = await startTestDatabase(55_437);
    await database.seedThenRestrict(`
      INSERT INTO plans (id, code, name, monthly_fee_cents, fee_bps) VALUES ('${PLAN}', 'starter', 'Starter', 2900, 500);
      INSERT INTO tenants (id, name, status, plan_id, notification_email, updated_at) VALUES
        ('${SHOP}', 'Sunshine Prints', 'ACTIVE', '${PLAN}', 'a@example.com', now());
      INSERT INTO locations (id, tenant_id, name, address, city, state, zip, county) VALUES
        ('${LOCATION}', '${SHOP}', 'Brickell', '1 St', 'Miami', 'FL', '33131', 'Miami-Dade');
      INSERT INTO edge_agents (id, tenant_id, location_id, name, key_hash) VALUES
        ('${AGENT}', '${SHOP}', '${LOCATION}', 'Front PC', '${sha('agent-key')}');
      INSERT INTO printers (id, tenant_id, location_id, agent_id, name, vendor, ipp_uri, status, minimum_order_cents, updated_at) VALUES
        ('${PRINTER}', '${SHOP}', '${LOCATION}', '${AGENT}', 'Front desk', 'KYOCERA', 'ipp://10.0.0.5/ipp/print', 'ONLINE', 0, now());
      INSERT INTO printer_prices (id, tenant_id, printer_id, paper_size, color_mode, per_impression_cents) VALUES
        ('01970000-0000-7000-8000-0000000c0001', '${SHOP}', '${PRINTER}', 'LETTER', 'BW', 15);
    `);
    t = await createTestApp(database, { env: { AGENT_HEARTBEAT_SECONDS: '300' }, clock: { now: () => now } });
    gateway = t.app.get(PAYMENT_GATEWAY);
  });

  afterAll(async () => {
    await t?.app.close();
    await database?.stop();
  });

  beforeEach(() => {
    now = T0;
    vi.restoreAllMocks();
  });

  const http = () => request(t.app.getHttpServer());
  const sql = <R>(text: string, params: unknown[] = []) => database.asSuperuser((db) => db.query<R>(text, params)).then((r) => r.rows);
  const pay = (o: { orderId: string; accessToken: string }, sourceToken: string = FAKE_TOKENS.OK, key: string = randomUUID()) =>
    http().post(`/orders/${o.orderId}/payment`).auth(o.accessToken, { type: 'bearer' }).set('Idempotency-Key', key).send({ sourceToken });

  async function draftOrder() {
    const created = await http().post(`/q/${t.qr(PRINTER, SHOP)}/orders`).expect(201);
    return created.body as { orderId: string; accessToken: string };
  }
  /** READY, with a clean 3-page PDF (as the doc-worker leaves it). */
  async function readyOrder() {
    const o = await draftOrder();
    await sql(
      `WITH d AS (
         INSERT INTO documents (id, tenant_id, order_id, original_filename, declared_mime_type, size_bytes, quarantine_key, clean_key, clean_size_bytes, sha256, page_count, scan_status, uploaded_at)
         VALUES (gen_random_uuid(), $1, $2, 'a.pdf', 'application/pdf', 900, 'q/x', $3, 777, repeat('c', 64), 3, 'CLEAN', now())
       )
       UPDATE orders SET status = 'READY', version = version + 1 WHERE id = $2`,
      [SHOP, o.orderId, cleanPdfKey(SHOP, o.orderId)],
    );
    return o;
  }
  async function quotedOrder() {
    const o = await readyOrder();
    await http()
      .put(`/orders/${o.orderId}/options`)
      .auth(o.accessToken, { type: 'bearer' })
      .send({ paperSize: 'LETTER', colorMode: 'BW', duplex: false, copies: 1 })
      .expect(200);
    return o;
  }
  /** Pretends nobody touched the order since `when`. */
  const touchedAt = (orderId: string, when: Date) => sql('UPDATE orders SET updated_at = $2 WHERE id = $1', [orderId, when]);
  const statusOf = async (orderId: string) => (await sql<{ status: string }>('SELECT status FROM orders WHERE id = $1', [orderId]))[0]!.status;
  const paymentOf = async (orderId: string) =>
    (await sql<{ id: string; status: string; failure_code: string | null; provider_payment_id: string | null }>(
      'SELECT id, status, failure_code, provider_payment_id FROM payments WHERE order_id = $1 ORDER BY created_at DESC LIMIT 1',
      [orderId],
    ))[0]!;
  const lastEvent = async (orderId: string) =>
    (await sql<{ from_status: string; to_status: string; actor: string; reason: string | null }>(
      'SELECT from_status, to_status, actor, reason FROM order_events WHERE order_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1',
      [orderId],
    ))[0]!;
  const voidsOf = (paymentId: string) => sql<{ type: string }>('SELECT type FROM outbox_events WHERE aggregate_id = $1', [paymentId]);

  describe('attention report (D-108)', () => {
    // First: later tests leave many orders in states the report counts.
    it('lists what needs a person, by order id, and logs it', async () => {
      const decision = await quotedOrder();
      await pay(decision).expect(202);
      await sql(`UPDATE orders SET status = 'NEEDS_ATTENTION' WHERE id = $1`, [decision.orderId]);
      await sql('UPDATE payments SET authorized_at = $2 WHERE order_id = $1', [decision.orderId, at(-6 * DAY)]);

      const unacked = await quotedOrder();
      await pay(unacked).expect(202);
      await sql('UPDATE print_jobs SET dispatched_at = $2 WHERE order_id = $1', [unacked.orderId, at(-11 * MIN)]);

      const failed = await quotedOrder();
      await pay(failed).expect(202);
      const failedPayment = await paymentOf(failed.orderId);
      await sql(
        `INSERT INTO outbox_events (id, tenant_id, aggregate_type, aggregate_id, type, payload, attempts)
         VALUES (gen_random_uuid(), $1, 'payment', $2, 'payment.capture', '{}', $3)`,
        [SHOP, failedPayment.id, MAX_SETTLEMENT_ATTEMPTS],
      );

      const stuck = await readyOrder();
      await sql(`UPDATE orders SET status = 'PROCESSING' WHERE id = $1`, [stuck.orderId]);
      await sql(`UPDATE documents SET scan_status = 'PENDING', uploaded_at = $2 WHERE order_id = $1`, [stuck.orderId, at(-11 * MIN)]);

      const fresh = await quotedOrder();
      await pay(fresh).expect(202); // dispatched just now: not stuck

      const warn = vi.spyOn((t.app.get(AttentionReport) as unknown as { log: { warn: (m: string) => void } }).log, 'warn');
      const summary = await t.app.get(AttentionReport).run();

      expect(summary.awaitingDecision).toEqual({ count: 1, orderIds: [decision.orderId] });
      expect(summary.authorizationsExpiring).toEqual({ count: 1, orderIds: [decision.orderId] });
      expect(summary.settlementsFailed).toEqual({ count: 1, orderIds: [failed.orderId] });
      expect(summary.documentsStuck).toEqual({ count: 1, orderIds: [stuck.orderId] });
      expect(summary.jobsUnacknowledged).toEqual({ count: 1, orderIds: [unacked.orderId] });
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(`jobsUnacknowledged=1 [${unacked.orderId}]`));
    });
  });

  describe('abandoned orders (D-106)', () => {
    it('closes DRAFT and READY as CANCELLED and QUOTED as EXPIRED after a day without activity, with history', async () => {
      const draft = await draftOrder();
      const ready = await readyOrder();
      const quoted = await quotedOrder();
      for (const o of [draft, ready, quoted]) await touchedAt(o.orderId, at(-25 * HOUR));

      await t.app.get(ExpireAbandonedOrders).run();

      expect(await statusOf(draft.orderId)).toBe('CANCELLED');
      expect(await statusOf(ready.orderId)).toBe('CANCELLED');
      expect(await statusOf(quoted.orderId)).toBe('EXPIRED');
      expect(await lastEvent(quoted.orderId)).toEqual({ from_status: 'QUOTED', to_status: 'EXPIRED', actor: SWEEP_ACTOR, reason: 'ABANDONED' });
      // The customer's link now shows the final state.
      const view = await http().get(`/orders/${quoted.orderId}`).auth(quoted.accessToken, { type: 'bearer' }).expect(200);
      expect(view.body.status).toBe('EXPIRED');
    });

    it('leaves orders with recent activity alone, even when their 15-minute price has expired', async () => {
      const quoted = await quotedOrder();
      await touchedAt(quoted.orderId, at(-22 * HOUR));
      now = at(1 * HOUR); // 23 h idle. The price froze for 15 min: long gone, but the customer can still ask for a new one
      await t.app.get(ExpireAbandonedOrders).run();
      expect(await statusOf(quoted.orderId)).toBe('QUOTED');
    });

    it('never touches an order whose payment is in flight (PENDING), nor one that is printing', async () => {
      const inFlight = await quotedOrder();
      await pay(inFlight, FAKE_TOKENS.UNAVAILABLE).expect(503);
      const queued = await quotedOrder();
      await pay(queued).expect(202);
      for (const o of [inFlight, queued]) await touchedAt(o.orderId, at(-3 * DAY));

      await t.app.get(ExpireAbandonedOrders).run();

      expect(await statusOf(inFlight.orderId)).toBe('QUOTED');
      expect(await statusOf(queued.orderId)).toBe('QUEUED');
    });

    it('voids an authorization left on an order it expires, through the outbox', async () => {
      // Authorized while the order changed (D-102): the money is held and the order stayed QUOTED.
      const o = await quotedOrder();
      await pay(o).expect(202);
      await sql(`UPDATE orders SET status = 'QUOTED' WHERE id = $1`, [o.orderId]);
      await sql(`DELETE FROM outbox_events`);
      await touchedAt(o.orderId, at(-25 * HOUR));

      await t.app.get(ExpireAbandonedOrders).run();

      expect(await statusOf(o.orderId)).toBe('EXPIRED');
      const p = await paymentOf(o.orderId);
      expect(await voidsOf(p.id)).toEqual([{ type: 'payment.void' }]);
    });
  });

  describe('PENDING payments (D-107)', () => {
    it('finds an authorization whose answer was lost and prints the order, as the webhook would', async () => {
      const o = await quotedOrder();
      await pay(o, FAKE_TOKENS.LOST_ANSWER).expect(503);
      expect((await paymentOf(o.orderId)).status).toBe('PENDING');
      const sweep = t.app.get(ResolvePendingPayments);

      now = at(1 * MIN); // too young: the checkout may still be retrying
      expect(await sweep.runOnce()).toBe(0);
      expect((await paymentOf(o.orderId)).status).toBe('PENDING');

      now = at(3 * MIN);
      await sweep.runOnce();
      const p = await paymentOf(o.orderId);
      expect(p).toMatchObject({ status: 'AUTHORIZED', provider_payment_id: `fake_${p.id}` });
      expect(await statusOf(o.orderId)).toBe('QUEUED');
      expect(await lastEvent(o.orderId)).toMatchObject({ to_status: 'QUEUED', actor: PAYMENT_SWEEP_ACTOR });
    });

    it('voids it instead when the order can no longer print (the price expired meanwhile)', async () => {
      const o = await quotedOrder();
      await pay(o, FAKE_TOKENS.LOST_ANSWER).expect(503);
      now = at(20 * MIN);
      await t.app.get(ResolvePendingPayments).runOnce();
      const p = await paymentOf(o.orderId);
      expect(p.status).toBe('AUTHORIZED');
      expect(await voidsOf(p.id)).toEqual([{ type: 'payment.void' }]);
      expect(await statusOf(o.orderId)).toBe('QUOTED');
    });

    it('fails a payment the provider never saw, but only after 15 minutes; the customer can then pay again', async () => {
      const o = await quotedOrder();
      await pay(o, FAKE_TOKENS.UNAVAILABLE).expect(503);
      const sweep = t.app.get(ResolvePendingPayments);

      now = at(5 * MIN);
      await sweep.runOnce();
      expect((await paymentOf(o.orderId)).status).toBe('PENDING');

      now = at(16 * MIN);
      await sweep.runOnce();
      expect(await paymentOf(o.orderId)).toMatchObject({ status: 'FAILED', failure_code: NOT_AUTHORIZED_CODE });

      // A new attempt (new key, new price) goes through.
      now = T0;
      await http()
        .put(`/orders/${o.orderId}/options`)
        .auth(o.accessToken, { type: 'bearer' })
        .send({ paperSize: 'LETTER', colorMode: 'BW', duplex: false, copies: 1 })
        .expect(200);
      await pay(o).expect(202);
    });

    it('records a decline the provider gave while we were not listening', async () => {
      const o = await quotedOrder();
      await pay(o, FAKE_TOKENS.UNAVAILABLE).expect(503);
      vi.spyOn(gateway, 'lookup').mockResolvedValue({ outcome: 'DECLINED', code: 'CARD_DECLINED' });
      now = at(3 * MIN);
      await t.app.get(ResolvePendingPayments).runOnce();
      expect(await paymentOf(o.orderId)).toMatchObject({ status: 'FAILED', failure_code: 'CARD_DECLINED' });
    });

    it('keeps the payment PENDING when the provider does not answer the lookup either', async () => {
      const o = await quotedOrder();
      await pay(o, FAKE_TOKENS.UNAVAILABLE).expect(503);
      vi.spyOn(gateway, 'lookup').mockRejectedValue(new PaymentProviderUnavailableError('down'));
      now = at(30 * MIN);
      await t.app.get(ResolvePendingPayments).runOnce();
      expect((await paymentOf(o.orderId)).status).toBe('PENDING');
    });
  });

  describe('scheduler and old webhooks (D-109, D-110)', () => {
    it('one frequent pass resolves payments first, then closes what they freed', async () => {
      const o = await quotedOrder();
      await pay(o, FAKE_TOKENS.UNAVAILABLE).expect(503);
      await touchedAt(o.orderId, at(-2 * DAY));
      now = at(20 * MIN);
      await t.app.get(SweepScheduler).frequent.tick();
      expect((await paymentOf(o.orderId)).status).toBe('FAILED');
      expect(await statusOf(o.orderId)).toBe('EXPIRED');
    });

    it('deletes processed webhook events older than 30 days and keeps the rest', async () => {
      const insert = (id: string, received: Date, processed: Date | null) =>
        sql(
          `INSERT INTO webhook_events (id, provider, provider_event_id, type, payload, received_at, processed_at)
           VALUES (gen_random_uuid(), 'FAKE', $1, 'payment.updated', '{}', $2, $3)`,
          [id, received, processed],
        );
      await insert('old-done', at(-31 * DAY), at(-31 * DAY));
      await insert('old-unprocessed', at(-31 * DAY), null);
      await insert('recent-done', at(-1 * DAY), at(-1 * DAY));

      expect(await t.app.get(PurgeWebhookEvents).run()).toBe(1);
      const left = await sql<{ provider_event_id: string }>('SELECT provider_event_id FROM webhook_events ORDER BY provider_event_id');
      expect(left.map((r) => r.provider_event_id)).toEqual(['old-unprocessed', 'recent-done']);
    });
  });
});
