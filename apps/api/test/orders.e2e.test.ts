import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from './support/test-app.js';
import { startTestDatabase, type TestDatabase } from '@selfprint/db/testing';

const PLAN = '01940000-0000-7000-8000-000000000001';
const SHOP = '01940000-0000-7000-8000-00000000000a';
const LOCATION = '01940000-0000-7000-8000-00000000a001';
const PRINTER = '01940000-0000-7000-8000-0000000000a1';
const PRINTER_OFFLINE = '01940000-0000-7000-8000-0000000000a2';
const AGENT = '01940000-0000-7000-8000-0000000e0001';
const NOW = new Date('2027-01-15T15:00:00.000Z');

describe('customer order flow: create -> (file ready) -> quote', () => {
  let database: TestDatabase;
  let t: TestApp;

  beforeAll(async () => {
    database = await startTestDatabase(55_433);
    await database.seedThenRestrict(`
      INSERT INTO plans (id, code, name, monthly_fee_cents, fee_bps) VALUES ('${PLAN}', 'starter', 'Starter', 2900, 500);
      INSERT INTO tenants (id, name, status, plan_id, notification_email, updated_at)
        VALUES ('${SHOP}', 'Sunshine Prints', 'ACTIVE', '${PLAN}', 'a@example.com', now());
      INSERT INTO locations (id, tenant_id, name, address, city, state, zip, county)
        VALUES ('${LOCATION}', '${SHOP}', 'Brickell', '1 St', 'Miami', 'FL', '33131', 'Miami-Dade');
      INSERT INTO edge_agents (id, tenant_id, location_id, name) VALUES ('${AGENT}', '${SHOP}', '${LOCATION}', 'Front PC');
      INSERT INTO printers (id, tenant_id, location_id, agent_id, name, vendor, ipp_uri, status, minimum_order_cents, updated_at) VALUES
        ('${PRINTER}', '${SHOP}', '${LOCATION}', '${AGENT}', 'Front desk', 'KYOCERA', 'ipp://10.0.0.5/ipp/print', 'ONLINE', 100, now()),
        ('${PRINTER_OFFLINE}', '${SHOP}', '${LOCATION}', '${AGENT}', 'Back room', 'KYOCERA', 'ipp://10.0.0.6/ipp/print', 'OFFLINE', 0, now());
      INSERT INTO printer_prices (id, tenant_id, printer_id, paper_size, color_mode, per_impression_cents) VALUES
        ('01940000-0000-7000-8000-0000000c0001', '${SHOP}', '${PRINTER}', 'LETTER', 'BW', 15),
        ('01940000-0000-7000-8000-0000000c0002', '${SHOP}', '${PRINTER}', 'LETTER', 'COLOR', 75);
    `);
    t = await createTestApp(database, { env: { SALES_TAX_BPS: '700' }, clock: { now: () => NOW } });
  });

  afterAll(async () => {
    await t?.app.close();
    await database?.stop();
  });

  const http = () => request(t.app.getHttpServer());

  async function newOrder() {
    const res = await http().post(`/q/${t.qr(PRINTER, SHOP)}/orders`).expect(201);
    return res.body as { orderId: string; shortCode: string; accessToken: string };
  }

  /** Stands in for the doc-worker (next block): attaches a clean 10-page PDF and marks the order READY. */
  async function markFileReady(orderId: string, pageCount = 10) {
    await database.asSuperuser((db) =>
      db.query(
        `WITH d AS (
           INSERT INTO documents (id, tenant_id, order_id, original_filename, declared_mime_type, size_bytes, quarantine_key, clean_key, sha256, page_count, scan_status)
           VALUES (gen_random_uuid(), $1, $2, 'thesis.pdf', 'application/pdf', 1000, 'q/x', 'c/x', repeat('a', 64), $3, 'CLEAN')
         )
         UPDATE orders SET status = 'READY', version = version + 1 WHERE id = $2`,
        [SHOP, orderId, pageCount],
      ),
    );
  }

  it('creates a DRAFT order and returns its access token once', async () => {
    const order = await newOrder();
    expect(order.accessToken).toHaveLength(64);
    expect(order.shortCode).toMatch(/^[234679ACDEFGHJKMNPQRTUVWXYZ]{6}$/);

    const res = await http().get(`/orders/${order.orderId}`).auth(order.accessToken, { type: 'bearer' }).expect(200);
    expect(res.body).toMatchObject({ id: order.orderId, status: 'DRAFT', document: null, options: null, quote: null });

    const history = await database.asSuperuser((db) =>
      db.query<{ to_status: string }>('SELECT to_status FROM order_events WHERE order_id = $1', [order.orderId]),
    );
    expect(history.rows).toEqual([{ to_status: 'DRAFT' }]);
  });

  it('refuses orders on a printer that is offline', async () => {
    const res = await http().post(`/q/${t.qr(PRINTER_OFFLINE, SHOP)}/orders`).expect(409);
    expect(res.body.code).toBe('PRINTER_NOT_ACCEPTING_ORDERS');
  });

  it('protects the order: no token -> 401, another order token -> 404', async () => {
    const a = await newOrder();
    const b = await newOrder();
    await http().get(`/orders/${a.orderId}`).expect(401);
    const res = await http().get(`/orders/${a.orderId}`).auth(b.accessToken, { type: 'bearer' }).expect(404);
    expect(res.body.code).toBe('ORDER_NOT_FOUND');
  });

  it('cannot quote before the file is validated', async () => {
    const order = await newOrder();
    const res = await http()
      .put(`/orders/${order.orderId}/options`)
      .auth(order.accessToken, { type: 'bearer' })
      .send({ paperSize: 'LETTER', colorMode: 'BW', duplex: false, copies: 1 })
      .expect(409);
    expect(res.body.code).toBe('INVALID_ORDER_TRANSITION');
  });

  it('quotes, freezes the price, and re-quotes when options change', async () => {
    const order = await newOrder();
    await markFileReady(order.orderId);
    const put = (body: object) =>
      http().put(`/orders/${order.orderId}/options`).auth(order.accessToken, { type: 'bearer' }).send(body);

    // 10 pages x 2 copies x 15 c = 300 c; tax 7 % = 21 c.
    const first = await put({ paperSize: 'LETTER', colorMode: 'BW', duplex: false, copies: 2 }).expect(200);
    expect(first.body.status).toBe('QUOTED');
    expect(first.body.quote).toEqual({
      impressions: 20,
      unitPriceCents: 15,
      printSubtotalCents: 300,
      minimumAdjustmentCents: 0,
      subtotalCents: 300,
      taxCents: 21,
      totalCents: 321,
      expiresAt: '2027-01-15T15:15:00.000Z', // frozen clock + 15 min
    });
    expect(first.body).not.toHaveProperty('platformFeeCents'); // internal, never shown to the customer

    // Re-quote in color: 20 x 75 c = 1500 c; tax 105 c.
    const second = await put({ paperSize: 'LETTER', colorMode: 'COLOR', duplex: false, copies: 2 }).expect(200);
    expect(second.body.quote.totalCents).toBe(1605);

    const fee = await database.asSuperuser((db) =>
      db.query<{ fee_bps: number; platform_fee_cents: number; version: number }>(
        'SELECT fee_bps, platform_fee_cents, version FROM orders WHERE id = $1',
        [order.orderId],
      ),
    );
    // 5 % of the pre-tax 1500 c. Version: create 0 -> ready 1 -> quote 2 -> re-quote 3.
    expect(fee.rows[0]).toEqual({ fee_bps: 500, platform_fee_cents: 75, version: 3 });
  });

  it('applies the shop minimum on small orders', async () => {
    const order = await newOrder();
    await markFileReady(order.orderId, 1);
    const res = await http()
      .put(`/orders/${order.orderId}/options`)
      .auth(order.accessToken, { type: 'bearer' })
      .send({ paperSize: 'LETTER', colorMode: 'BW', duplex: false, copies: 1 })
      .expect(200);
    expect(res.body.quote).toMatchObject({ printSubtotalCents: 15, minimumAdjustmentCents: 85, subtotalCents: 100, totalCents: 107 });
  });

  it('rejects options the printer does not offer (422) and malformed bodies (400)', async () => {
    const order = await newOrder();
    await markFileReady(order.orderId);
    const put = (body: object) =>
      http().put(`/orders/${order.orderId}/options`).auth(order.accessToken, { type: 'bearer' }).send(body);

    expect((await put({ paperSize: 'TABLOID', colorMode: 'BW', duplex: false, copies: 1 }).expect(422)).body.code).toBe(
      'PRICE_NOT_CONFIGURED',
    );
    expect((await put({ paperSize: 'LETTER', colorMode: 'BW', duplex: false, copies: 51 }).expect(422)).body.code).toBe(
      'INVALID_PRINT_OPTIONS',
    );
    expect((await put({ paperSize: 'LETTER', colorMode: 'BW', duplex: false, copies: 'two' }).expect(400)).body.code).toBe(
      'VALIDATION_FAILED',
    );
    expect(
      (await put({ paperSize: 'LETTER', colorMode: 'BW', duplex: false, copies: 1, price: 0 }).expect(400)).body.code,
    ).toBe('VALIDATION_FAILED');
  });
});
