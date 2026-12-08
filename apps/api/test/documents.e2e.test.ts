import { startTestDatabase, type TestDatabase } from '@selfprint/db/testing';
import { cleanPdfKey, originalKey, previewKey } from '@selfprint/storage';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, TEST_BUCKETS, type TestApp } from './support/test-app.js';

const PLAN = '01950000-0000-7000-8000-000000000001';
const SHOP = '01950000-0000-7000-8000-00000000000a';
const LOCATION = '01950000-0000-7000-8000-00000000a001';
const PRINTER = '01950000-0000-7000-8000-0000000000a1';
const AGENT = '01950000-0000-7000-8000-0000000e0001';
const NOW = new Date('2027-01-15T15:00:00.000Z');
const MAX = 1000; // small limit so tests can exceed it cheaply

describe('document upload: request form -> upload to S3 -> complete -> (doc-worker) -> previews', () => {
  let database: TestDatabase;
  let t: TestApp;

  beforeAll(async () => {
    database = await startTestDatabase(55_434);
    await database.seedThenRestrict(`
      INSERT INTO plans (id, code, name, monthly_fee_cents, fee_bps) VALUES ('${PLAN}', 'starter', 'Starter', 2900, 500);
      INSERT INTO tenants (id, name, status, plan_id, notification_email, updated_at)
        VALUES ('${SHOP}', 'Sunshine Prints', 'ACTIVE', '${PLAN}', 'a@example.com', now());
      INSERT INTO locations (id, tenant_id, name, address, city, state, zip, county)
        VALUES ('${LOCATION}', '${SHOP}', 'Brickell', '1 St', 'Miami', 'FL', '33131', 'Miami-Dade');
      INSERT INTO edge_agents (id, tenant_id, location_id, name) VALUES ('${AGENT}', '${SHOP}', '${LOCATION}', 'Front PC');
      INSERT INTO printers (id, tenant_id, location_id, agent_id, name, vendor, ipp_uri, status, minimum_order_cents, updated_at)
        VALUES ('${PRINTER}', '${SHOP}', '${LOCATION}', '${AGENT}', 'Front desk', 'KYOCERA', 'ipp://10.0.0.5/ipp/print', 'ONLINE', 100, now());
    `);
    t = await createTestApp(database, { env: { MAX_UPLOAD_BYTES: String(MAX) }, clock: { now: () => NOW } });
  });

  afterAll(async () => {
    await t?.app.close();
    await database?.stop();
  });

  const http = () => request(t.app.getHttpServer());

  async function newOrder() {
    const res = await http().post(`/q/${t.qr(PRINTER, SHOP)}/orders`).expect(201);
    return res.body as { orderId: string; accessToken: string };
  }
  const pdf = { filename: 'thesis.pdf', contentType: 'application/pdf', sizeBytes: 500 };

  it('returns a presigned POST form for the quarantine bucket, signed for the public S3 host', async () => {
    const o = await newOrder();
    const res = await http().post(`/orders/${o.orderId}/document`).auth(o.accessToken, { type: 'bearer' }).send(pdf).expect(201);

    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toMatchObject({ url: `http://localhost:9000/${TEST_BUCKETS.quarantine}`, maxBytes: MAX });
    expect(res.body.expiresAt).toBe('2027-01-15T15:10:00.000Z');
    expect(res.body.fields).toMatchObject({ key: originalKey(SHOP, o.orderId), 'Content-Type': 'application/pdf' });
    const policy = JSON.parse(Buffer.from(res.body.fields.Policy, 'base64').toString('utf8'));
    expect(policy.conditions).toContainEqual(['content-length-range', 1, MAX]);

    const order = await http().get(`/orders/${o.orderId}`).auth(o.accessToken, { type: 'bearer' }).expect(200);
    expect(order.body.status).toBe('DRAFT');
    expect(order.body.document).toEqual({
      filename: 'thesis.pdf',
      stage: 'AWAITING_UPLOAD',
      pageCount: null,
      rejectReason: null,
      previews: [],
    });
  });

  it('keeps only the file name, never a path or control characters the browser sends', async () => {
    const o = await newOrder();
    await http()
      .post(`/orders/${o.orderId}/document`)
      .auth(o.accessToken, { type: 'bearer' })
      .send({ ...pdf, filename: 'C:\\fakepath\\..\\my\nthesis.pdf' })
      .expect(201);
    const order = await http().get(`/orders/${o.orderId}`).auth(o.accessToken, { type: 'bearer' });
    expect(order.body.document.filename).toBe('mythesis.pdf');
  });

  it('refuses types and sizes the domain does not allow (422), and malformed bodies (400)', async () => {
    const o = await newOrder();
    const send = (body: object) => http().post(`/orders/${o.orderId}/document`).auth(o.accessToken, { type: 'bearer' }).send(body);
    expect((await send({ ...pdf, contentType: 'text/html' }).expect(422)).body.code).toBe('UNSUPPORTED_FILE_TYPE');
    expect((await send({ ...pdf, sizeBytes: MAX + 1 }).expect(422)).body.code).toBe('FILE_TOO_LARGE');
    expect((await send({ ...pdf, bucket: 'other' }).expect(400)).body.code).toBe('VALIDATION_FAILED');
  });

  it('complete: refuses when no form was asked for, or when nothing reached S3', async () => {
    const o = await newOrder();
    const complete = () => http().post(`/orders/${o.orderId}/document/complete`).auth(o.accessToken, { type: 'bearer' });
    expect((await complete().expect(409)).body.code).toBe('UPLOAD_NOT_REQUESTED');
    await http().post(`/orders/${o.orderId}/document`).auth(o.accessToken, { type: 'bearer' }).send(pdf).expect(201);
    expect((await complete().expect(409)).body.code).toBe('UPLOAD_NOT_FOUND');
  });

  it('complete: moves DRAFT -> PROCESSING with the size S3 reports, and is safe to repeat', async () => {
    const o = await newOrder();
    await http().post(`/orders/${o.orderId}/document`).auth(o.accessToken, { type: 'bearer' }).send(pdf).expect(201);
    t.storage.put(TEST_BUCKETS.quarantine, originalKey(SHOP, o.orderId), new Uint8Array(321));

    const res = await http().post(`/orders/${o.orderId}/document/complete`).auth(o.accessToken, { type: 'bearer' }).expect(202);
    expect(res.body).toMatchObject({ status: 'PROCESSING', document: { stage: 'PROCESSING' } });
    await http().post(`/orders/${o.orderId}/document/complete`).auth(o.accessToken, { type: 'bearer' }).expect(202);

    const rows = await database.asSuperuser(async (db) => ({
      doc: (
        await db.query<{ size_bytes: number; uploaded_at: Date | null }>(
          'SELECT size_bytes, uploaded_at FROM documents WHERE order_id = $1',
          [o.orderId],
        )
      ).rows[0],
      events: (
        await db.query<{ to_status: string }>('SELECT to_status FROM order_events WHERE order_id = $1 ORDER BY created_at', [o.orderId])
      ).rows,
    }));
    expect(rows.doc).toEqual({ size_bytes: 321, uploaded_at: NOW });
    expect(rows.events.map((e) => e.to_status)).toEqual(['DRAFT', 'PROCESSING']);

    // Once processing started, a different file means a new order.
    const again = await http().post(`/orders/${o.orderId}/document`).auth(o.accessToken, { type: 'bearer' }).send(pdf).expect(409);
    expect(again.body.code).toBe('INVALID_ORDER_TRANSITION');
  });

  it('once the doc-worker marks it CLEAN, the order shows page count and signed preview URLs', async () => {
    const o = await newOrder();
    await http().post(`/orders/${o.orderId}/document`).auth(o.accessToken, { type: 'bearer' }).send(pdf).expect(201);
    t.storage.put(TEST_BUCKETS.quarantine, originalKey(SHOP, o.orderId), new Uint8Array(100));
    await http().post(`/orders/${o.orderId}/document/complete`).auth(o.accessToken, { type: 'bearer' }).expect(202);

    // Stand-in for the doc-worker (its own tests cover the real thing).
    await database.asSuperuser((db) =>
      db.query(
        `WITH d AS (UPDATE documents SET scan_status = 'CLEAN', page_count = 7, preview_count = 2, clean_key = $2, sha256 = repeat('a', 64)
                    WHERE order_id = $1)
         UPDATE orders SET status = 'READY', version = version + 1 WHERE id = $1`,
        [o.orderId, cleanPdfKey(SHOP, o.orderId)],
      ),
    );

    const res = await http().get(`/orders/${o.orderId}`).auth(o.accessToken, { type: 'bearer' }).expect(200);
    expect(res.body.status).toBe('READY');
    expect(res.body.document).toMatchObject({ stage: 'CLEAN', pageCount: 7, rejectReason: null });
    expect(res.body.document.previews).toHaveLength(2);
    const first = new URL(res.body.document.previews[0].url);
    expect(first.host).toBe('localhost:9000');
    expect(first.pathname).toBe(`/${TEST_BUCKETS.clean}/${previewKey(SHOP, o.orderId, 1)}`);
    expect(first.searchParams.get('X-Amz-Expires')).toBe('600');
  });

  it('a rejected file shows its reason and no previews', async () => {
    const o = await newOrder();
    await http().post(`/orders/${o.orderId}/document`).auth(o.accessToken, { type: 'bearer' }).send(pdf).expect(201);
    await database.asSuperuser((db) =>
      db.query(
        `WITH d AS (UPDATE documents SET scan_status = 'REJECTED', reject_reason = 'ENCRYPTED', uploaded_at = now() WHERE order_id = $1)
         UPDATE orders SET status = 'REJECTED', version = version + 1 WHERE id = $1`,
        [o.orderId],
      ),
    );
    const res = await http().get(`/orders/${o.orderId}`).auth(o.accessToken, { type: 'bearer' }).expect(200);
    expect(res.body.document).toMatchObject({ stage: 'REJECTED', rejectReason: 'ENCRYPTED', pageCount: null, previews: [] });
  });

  it('another order token cannot ask for an upload form (same 404 as a missing order)', async () => {
    const a = await newOrder();
    const b = await newOrder();
    await http().post(`/orders/${a.orderId}/document`).auth(b.accessToken, { type: 'bearer' }).send(pdf).expect(404);
  });
});
