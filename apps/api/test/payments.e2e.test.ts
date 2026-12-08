import { createHash, randomUUID } from 'node:crypto';
import { startTestDatabase, type TestDatabase } from '@selfprint/db/testing';
import { cleanPdfKey } from '@selfprint/storage';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { RecordJobEvent } from '../src/modules/agents/application/record-job-event.use-case.js';
import { CUSTOMER_PAYMENT_ACTOR } from '../src/modules/payments/application/pay-order.use-case.js';
import { WEBHOOK_ACTOR } from '../src/modules/payments/application/apply-payment-webhook.use-case.js';
import { PAYMENT_GATEWAY, PaymentProviderUnavailableError } from '../src/modules/payments/application/payment-gateway.port.js';
import { FAKE_SIGNATURE_HEADER, FAKE_TOKENS, signFakeWebhook, type FakePaymentGateway } from '../src/modules/payments/infrastructure/fake-payment-gateway.js';
import { SettlementRelay } from '../src/modules/payments/infrastructure/settlement-relay.js';
import { createTestApp, TEST_WEBHOOK_SECRET, type TestApp } from './support/test-app.js';

const PLAN = '01970000-0000-7000-8000-000000000001';
const SHOP = '01970000-0000-7000-8000-00000000000a';
const LOCATION = '01970000-0000-7000-8000-00000000a001';
const AGENT = '01970000-0000-7000-8000-0000000a0001';
const PRINTER = '01970000-0000-7000-8000-0000000000a1';
const T0 = new Date('2027-01-20T15:00:00.000Z');
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

describe('payments: pay = print, settlement through the outbox, webhooks', () => {
  let database: TestDatabase;
  let t: TestApp;
  let gateway: FakePaymentGateway;
  let relay: SettlementRelay;
  let now = T0;

  beforeAll(async () => {
    database = await startTestDatabase(55_436);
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
    relay = t.app.get(SettlementRelay);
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

  /** An order of the shop, QUOTED, with a clean 3-page PDF (as the doc-worker leaves it). */
  async function quotedOrder() {
    const created = await http().post(`/q/${t.qr(PRINTER, SHOP)}/orders`).expect(201);
    const { orderId, accessToken } = created.body as { orderId: string; accessToken: string };
    await sql(
      `WITH d AS (
         INSERT INTO documents (id, tenant_id, order_id, original_filename, declared_mime_type, size_bytes, quarantine_key, clean_key, clean_size_bytes, sha256, page_count, scan_status)
         VALUES (gen_random_uuid(), $1, $2, 'a.pdf', 'application/pdf', 900, 'q/x', $3, 777, repeat('c', 64), 3, 'CLEAN')
       )
       UPDATE orders SET status = 'READY', version = version + 1 WHERE id = $2`,
      [SHOP, orderId, cleanPdfKey(SHOP, orderId)],
    );
    await http()
      .put(`/orders/${orderId}/options`)
      .auth(accessToken, { type: 'bearer' })
      .send({ paperSize: 'LETTER', colorMode: 'BW', duplex: false, copies: 1 })
      .expect(200);
    return { orderId, accessToken };
  }
  const order = async (id: string) =>
    (await sql<{ status: string; total_cents: number; platform_fee_cents: number }>(
      'SELECT status, total_cents, platform_fee_cents FROM orders WHERE id = $1',
      [id],
    ))[0]!;
  const paymentsOf = (orderId: string) =>
    sql<{ id: string; status: string; amount_cents: number; platform_fee_cents: number; provider: string; provider_payment_id: string | null; failure_code: string | null; request_key: string }>(
      'SELECT id, status, amount_cents, platform_fee_cents, provider, provider_payment_id, failure_code, request_key FROM payments WHERE order_id = $1 ORDER BY created_at',
      [orderId],
    );
  const outboxOf = (paymentId: string) =>
    sql<{ id: string; type: string; attempts: number; available_at: Date; published_at: Date | null }>(
      'SELECT id, type, attempts, available_at, published_at FROM outbox_events WHERE aggregate_id = $1 ORDER BY created_at',
      [paymentId],
    );
  const jobOf = async (orderId: string) => (await sql<{ id: string }>('SELECT id FROM print_jobs WHERE order_id = $1', [orderId]))[0];
  const report = (jobId: string, r: Parameters<RecordJobEvent['execute']>[2]) =>
    t.app.get(RecordJobEvent).execute({ agentId: AGENT, tenantId: SHOP }, jobId, r);
  function webhook(body: object, secret = TEST_WEBHOOK_SECRET, path = 'fake') {
    const raw = JSON.stringify(body);
    return http()
      .post(`/webhooks/payments/${path}`)
      .set('Content-Type', 'application/json')
      .set(FAKE_SIGNATURE_HEADER, signFakeWebhook(secret, raw))
      .send(raw);
  }

  describe('POST /orders/:id/payment', () => {
    it('authorizes the card and queues the order with its print job, in one go (pay = print)', async () => {
      const o = await quotedOrder();
      const authorize = vi.spyOn(gateway, 'authorize');
      const key = randomUUID();
      const res = await pay(o, FAKE_TOKENS.OK, key).expect(202);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toEqual({ orderId: o.orderId, status: 'QUEUED', payment: { status: 'AUTHORIZED' } });

      const before = await order(o.orderId);
      expect(before.status).toBe('QUEUED');
      const [p] = await paymentsOf(o.orderId);
      expect(p).toMatchObject({
        status: 'AUTHORIZED',
        amount_cents: before.total_cents,
        platform_fee_cents: before.platform_fee_cents,
        provider: 'FAKE',
        provider_payment_id: `fake_${p!.id}`,
        request_key: key,
      });
      // The provider got our payment id as idempotency key, and the amount and fee frozen in the quote.
      expect(authorize).toHaveBeenCalledWith(
        expect.objectContaining({ idempotencyKey: p!.id, amountCents: before.total_cents, appFeeCents: before.platform_fee_cents, referenceId: p!.id }),
      );
      expect(await jobOf(o.orderId)).toBeDefined();
      const [event] = await sql<{ actor: string }>(`SELECT actor FROM order_events WHERE order_id = $1 AND to_status = 'QUEUED'`, [o.orderId]);
      expect(event!.actor).toBe(CUSTOMER_PAYMENT_ACTOR);

      const view = await http().get(`/orders/${o.orderId}`).auth(o.accessToken, { type: 'bearer' }).expect(200);
      expect(view.body.payment).toEqual({ status: 'AUTHORIZED', failureCode: null });
    });

    it('a retry with the same key gets the same answer and never authorizes twice', async () => {
      const o = await quotedOrder();
      const key = randomUUID();
      const first = await pay(o, FAKE_TOKENS.OK, key).expect(202);
      const authorize = vi.spyOn(gateway, 'authorize');
      const again = await pay(o, FAKE_TOKENS.OK, key).expect(202);
      expect(again.body).toEqual(first.body);
      expect(authorize).not.toHaveBeenCalled();
      expect(await paymentsOf(o.orderId)).toHaveLength(1);
    });

    it('a declined card: 422, the order stays QUOTED; another card with a new key works', async () => {
      const o = await quotedOrder();
      const declined = await pay(o, FAKE_TOKENS.DECLINED).expect(422);
      expect(declined.body).toMatchObject({ code: 'PAYMENT_DECLINED', declineCode: 'CARD_DECLINED' });
      expect((await order(o.orderId)).status).toBe('QUOTED');
      const view = await http().get(`/orders/${o.orderId}`).auth(o.accessToken, { type: 'bearer' }).expect(200);
      expect(view.body.payment).toEqual({ status: 'FAILED', failureCode: 'CARD_DECLINED' });

      await pay(o).expect(202);
      expect((await paymentsOf(o.orderId)).map((p) => p.status)).toEqual(['FAILED', 'AUTHORIZED']);
    });

    it('provider timeout: 503 and PENDING; other keys wait; the same key resumes it', async () => {
      const o = await quotedOrder();
      const key = randomUUID();
      expect((await pay(o, FAKE_TOKENS.UNAVAILABLE, key).expect(503)).body.code).toBe('PAYMENT_PROVIDER_UNAVAILABLE');
      expect((await paymentsOf(o.orderId)).map((p) => p.status)).toEqual(['PENDING']);
      // While the outcome is unknown, a second attempt could hold the card twice: refused.
      expect((await pay(o).expect(409)).body.code).toBe('PAYMENT_IN_PROGRESS');

      await pay(o, FAKE_TOKENS.OK, key).expect(202);
      const payments = await paymentsOf(o.orderId);
      expect(payments.map((p) => p.status)).toEqual(['AUTHORIZED']);
      expect((await order(o.orderId)).status).toBe('QUEUED');
    });

    it('refuses before touching the card: no key, no token, expired quote, order not quoted', async () => {
      const authorize = vi.spyOn(gateway, 'authorize');
      const o = await quotedOrder();
      const noKey = await http().post(`/orders/${o.orderId}/payment`).auth(o.accessToken, { type: 'bearer' }).send({ sourceToken: FAKE_TOKENS.OK });
      expect(noKey.status).toBe(400);
      expect(noKey.body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
      await http().post(`/orders/${o.orderId}/payment`).set('Idempotency-Key', randomUUID()).send({ sourceToken: FAKE_TOKENS.OK }).expect(401);
      await pay(o, '').expect(400);

      now = new Date(T0.getTime() + 16 * 60_000); // the quote lives 15 min
      expect((await pay(o).expect(409)).body.code).toBe('QUOTE_EXPIRED');
      now = T0;

      const draft = (await http().post(`/q/${t.qr(PRINTER, SHOP)}/orders`).expect(201)).body as { orderId: string; accessToken: string };
      expect((await pay(draft).expect(409)).body.code).toBe('INVALID_ORDER_STATE');
      expect(authorize).not.toHaveBeenCalled();
      expect(await paymentsOf(o.orderId)).toHaveLength(0);
    });

    it('authorized while the order expired: nothing prints and the hold is voided through the outbox', async () => {
      const o = await quotedOrder();
      const real = gateway.authorize.bind(gateway);
      vi.spyOn(gateway, 'authorize').mockImplementation(async (r) => {
        now = new Date(T0.getTime() + 16 * 60_000); // the provider took long; the quote expired meanwhile
        return real(r);
      });
      expect((await pay(o).expect(409)).body.code).toBe('ORDER_CHANGED');
      expect((await order(o.orderId)).status).toBe('QUOTED');
      expect(await jobOf(o.orderId)).toBeUndefined();
      const [p] = await paymentsOf(o.orderId);
      expect(p!.status).toBe('AUTHORIZED');
      expect((await outboxOf(p!.id)).map((e) => e.type)).toEqual(['payment.void']);

      const voidCall = vi.spyOn(gateway, 'void');
      await relay.tick();
      expect(voidCall).toHaveBeenCalledWith({ providerPaymentId: p!.provider_payment_id, idempotencyKey: (await outboxOf(p!.id))[0]!.id });
      expect((await paymentsOf(o.orderId))[0]!.status).toBe('VOIDED');
    });
  });

  describe('settlement (D-101)', () => {
    it('a completed print is captured; a provider error is retried with backoff and the same key', async () => {
      const o = await quotedOrder();
      await pay(o).expect(202);
      const job = (await jobOf(o.orderId))!;
      await report(job.id, { type: 'job.accepted' });
      expect(await report(job.id, { type: 'job.completed', ippJobId: 7, impressionsCompleted: 3 })).toBe('APPLIED');
      expect((await order(o.orderId)).status).toBe('COMPLETED');
      const [p] = await paymentsOf(o.orderId);
      const [command] = await outboxOf(p!.id);
      expect(command).toMatchObject({ type: 'payment.capture', attempts: 0, published_at: null });

      const capture = vi.spyOn(gateway, 'capture').mockRejectedValueOnce(new PaymentProviderUnavailableError('down'));
      await relay.tick();
      expect((await paymentsOf(o.orderId))[0]!.status).toBe('AUTHORIZED');
      expect((await outboxOf(p!.id))[0]).toMatchObject({ attempts: 1, published_at: null, available_at: new Date(T0.getTime() + 5_000) });

      await relay.tick(); // not due yet
      expect(capture).toHaveBeenCalledTimes(1);

      now = new Date(T0.getTime() + 5_000);
      await relay.tick();
      expect(capture).toHaveBeenCalledTimes(2);
      expect(capture).toHaveBeenNthCalledWith(2, { providerPaymentId: p!.provider_payment_id, idempotencyKey: command!.id });
      expect((await paymentsOf(o.orderId))[0]!.status).toBe('CAPTURED');
      expect((await outboxOf(p!.id))[0]!.published_at).toEqual(now);

      await relay.tick(); // done: never captured again
      expect(capture).toHaveBeenCalledTimes(2);
    });

    it('PARTIAL and NEEDS_ATTENTION keep the money on hold for a person at the shop', async () => {
      for (const outcome of [
        { type: 'job.completed', ippJobId: 8, impressionsCompleted: 1 },
        { type: 'job.failed', outcome: 'UNKNOWN', impressionsCompleted: null, errorCode: 'lost' },
      ] as const) {
        const o = await quotedOrder();
        await pay(o).expect(202);
        const job = (await jobOf(o.orderId))!;
        await report(job.id, { type: 'job.accepted' });
        await report(job.id, outcome);
        expect(['PARTIAL', 'NEEDS_ATTENTION']).toContain((await order(o.orderId)).status);
        const [p] = await paymentsOf(o.orderId);
        expect(p!.status).toBe('AUTHORIZED');
        expect(await outboxOf(p!.id)).toEqual([]);
      }
    });
  });

  describe('webhooks (D-103)', () => {
    const event = (paymentId: string, status: string, extra: object = {}) => ({
      id: `evt_${randomUUID()}`,
      type: 'payment.updated',
      data: { paymentId, providerPaymentId: `fake_${paymentId}`, status, ...extra },
    });

    it('refuses a bad signature and unknown providers', async () => {
      const o = await quotedOrder();
      const body = event(randomUUID(), 'AUTHORIZED');
      expect((await webhook(body, 'not-the-secret-0123456789').expect(401)).body.code).toBe('INVALID_SIGNATURE');
      await webhook(body, TEST_WEBHOOK_SECRET, 'square').expect(404);
      expect((await order(o.orderId)).status).toBe('QUOTED');
    });

    it('settles a payment left PENDING by a timeout: AUTHORIZED queues the order, once', async () => {
      const o = await quotedOrder();
      await pay(o, FAKE_TOKENS.UNAVAILABLE).expect(503);
      const [p] = await paymentsOf(o.orderId);
      const body = event(p!.id, 'AUTHORIZED');
      expect((await webhook(body).expect(200)).body).toEqual({ received: true });
      expect((await paymentsOf(o.orderId))[0]!.status).toBe('AUTHORIZED');
      expect((await order(o.orderId)).status).toBe('QUEUED');
      const [queued] = await sql<{ actor: string }>(`SELECT actor FROM order_events WHERE order_id = $1 AND to_status = 'QUEUED'`, [o.orderId]);
      expect(queued!.actor).toBe(WEBHOOK_ACTOR);

      await webhook(body).expect(200); // the provider resends: nothing changes
      expect(await sql('SELECT id FROM print_jobs WHERE order_id = $1', [o.orderId])).toHaveLength(1);
    });

    it('FAILED for a pending payment frees the order for another card', async () => {
      const o = await quotedOrder();
      await pay(o, FAKE_TOKENS.UNAVAILABLE).expect(503);
      const [p] = await paymentsOf(o.orderId);
      await webhook(event(p!.id, 'FAILED', { failureCode: 'CARD_DECLINED' })).expect(200);
      expect((await paymentsOf(o.orderId))[0]).toMatchObject({ status: 'FAILED', failure_code: 'CARD_DECLINED' });
      await pay(o).expect(202);
    });

    it('records a capture done outside the relay; stale or unknown events change nothing', async () => {
      const o = await quotedOrder();
      await pay(o).expect(202);
      const [p] = await paymentsOf(o.orderId);
      await webhook(event(p!.id, 'CAPTURED')).expect(200);
      expect((await paymentsOf(o.orderId))[0]!.status).toBe('CAPTURED');
      await webhook(event(p!.id, 'AUTHORIZED')).expect(200); // out of order: ignored
      expect((await paymentsOf(o.orderId))[0]!.status).toBe('CAPTURED');
      await webhook(event(randomUUID(), 'CAPTURED')).expect(200); // not ours: acknowledged, ignored
    });
  });
});
