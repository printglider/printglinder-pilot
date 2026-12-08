import { createHash, randomUUID } from 'node:crypto';
import { startTestDatabase, type TestDatabase } from '@selfprint/db/testing';
import { cleanPdfKey } from '@selfprint/storage';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fakeAdminToken } from '../src/modules/admin/infrastructure/fake-admin-identity.js';
import { FAKE_TOKENS } from '../src/modules/payments/infrastructure/fake-payment-gateway.js';
import { SettlementRelay } from '../src/modules/payments/infrastructure/settlement-relay.js';
import { createTestApp, type TestApp } from './support/test-app.js';

const PLAN = '01970000-0000-7000-8000-000000000001';
const SHOP = '01970000-0000-7000-8000-00000000000a';
const OTHER = '01970000-0000-7000-8000-00000000000b';
const LOCATION = '01970000-0000-7000-8000-00000000a001';
const OTHER_LOCATION = '01970000-0000-7000-8000-00000000b001';
const AGENT = '01970000-0000-7000-8000-0000000a0001';
const PRINTER = '01970000-0000-7000-8000-0000000000a1';
const OTHER_PRINTER = '01970000-0000-7000-8000-0000000000b1';
const OWNER = '01970000-0000-7000-8000-0000000d0001';
const STAFF = '01970000-0000-7000-8000-0000000d0002';
const OUTSIDER = '01970000-0000-7000-8000-0000000d0003';
const LONER = '01970000-0000-7000-8000-0000000d0004';
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

describe('admin API (block 6a): login, access per shop, attention and resolution', () => {
  let database: TestDatabase;
  let t: TestApp;
  let relay: SettlementRelay;

  beforeAll(async () => {
    database = await startTestDatabase(55_438);
    await database.seedThenRestrict(`
      INSERT INTO plans (id, code, name, monthly_fee_cents, fee_bps) VALUES ('${PLAN}', 'starter', 'Starter', 2900, 500);
      INSERT INTO tenants (id, name, status, plan_id, notification_email, updated_at) VALUES
        ('${SHOP}', 'Sunshine Prints', 'ACTIVE', '${PLAN}', 'a@example.com', now()),
        ('${OTHER}', 'Gulf Copies', 'ACTIVE', '${PLAN}', 'b@example.com', now());
      INSERT INTO locations (id, tenant_id, name, address, city, state, zip, county) VALUES
        ('${LOCATION}', '${SHOP}', 'Brickell', '1 St', 'Miami', 'FL', '33131', 'Miami-Dade'),
        ('${OTHER_LOCATION}', '${OTHER}', 'Tampa', '2 St', 'Tampa', 'FL', '33602', 'Hillsborough');
      INSERT INTO edge_agents (id, tenant_id, location_id, name, key_hash) VALUES
        ('${AGENT}', '${SHOP}', '${LOCATION}', 'Front PC', '${sha('agent-key')}');
      INSERT INTO printers (id, tenant_id, location_id, agent_id, name, vendor, ipp_uri, status, minimum_order_cents, updated_at) VALUES
        ('${PRINTER}', '${SHOP}', '${LOCATION}', '${AGENT}', 'Front desk', 'KYOCERA', 'ipp://10.0.0.5/ipp/print', 'ONLINE', 0, now()),
        ('${OTHER_PRINTER}', '${OTHER}', '${OTHER_LOCATION}', NULL, 'Back room', 'KYOCERA', 'ipp://10.0.0.6/ipp/print', 'ONLINE', 0, now());
      INSERT INTO printer_prices (id, tenant_id, printer_id, paper_size, color_mode, per_impression_cents) VALUES
        ('01970000-0000-7000-8000-0000000c0001', '${SHOP}', '${PRINTER}', 'LETTER', 'BW', 15);
      INSERT INTO users (id, auth_provider_id, email) VALUES
        ('${OWNER}', 'owner_1', 'owner@example.com'),
        ('${STAFF}', 'staff_1', 'staff@example.com'),
        ('${OUTSIDER}', 'other_1', 'other@example.com'),
        ('${LONER}', 'loner_1', 'loner@example.com');
      INSERT INTO memberships (id, tenant_id, user_id, role) VALUES
        (gen_random_uuid(), '${SHOP}', '${OWNER}', 'OWNER'),
        (gen_random_uuid(), '${SHOP}', '${STAFF}', 'STAFF'),
        (gen_random_uuid(), '${OTHER}', '${OUTSIDER}', 'OWNER');
    `);
    // Real clock: the outbox rows get the database time, and the relay must see them as due.
    t = await createTestApp(database, { env: { AGENT_HEARTBEAT_SECONDS: '300' } });
    relay = t.app.get(SettlementRelay);
  });

  afterAll(async () => {
    await t?.app.close();
    await database?.stop();
  });

  beforeEach(async () => {
    // Commands from earlier tests must not be confused with this test's.
    await sql('UPDATE outbox_events SET published_at = now() WHERE published_at IS NULL');
  });

  const http = () => request(t.app.getHttpServer());
  const sql = <R>(text: string, params: unknown[] = []) => database.asSuperuser((db) => db.query<R>(text, params)).then((r) => r.rows);
  const as = (authProviderId: string) => ({ Authorization: `Bearer ${fakeAdminToken(authProviderId)}` });
  const shopUrl = (path: string, tenant = SHOP) => `/admin/tenants/${tenant}${path}`;
  const resolve = (orderId: string, action: string, user = 'staff_1') =>
    http().post(shopUrl(`/orders/${orderId}/resolution`)).set(as(user)).send({ action });

  /** An order of SHOP, paid (AUTHORIZED) and queued, as the customer leaves it. */
  async function paidOrder() {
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
    await http()
      .post(`/orders/${orderId}/payment`)
      .auth(accessToken, { type: 'bearer' })
      .set('Idempotency-Key', randomUUID())
      .send({ sourceToken: FAKE_TOKENS.OK })
      .expect(202);
    return orderId;
  }
  /** As the connector leaves it after a jam (job failed) or a short print. */
  async function orderIn(status: 'NEEDS_ATTENTION' | 'PARTIAL') {
    const orderId = await paidOrder();
    await sql(`UPDATE print_jobs SET state = 'FAILED', finished_at = now() WHERE order_id = $1`, [orderId]);
    await sql(`UPDATE orders SET status = $2, version = version + 1 WHERE id = $1`, [orderId, status]);
    return orderId;
  }
  const statusOf = async (id: string) => (await sql<{ status: string }>('SELECT status FROM orders WHERE id = $1', [id]))[0]!.status;
  const paymentOf = async (orderId: string) =>
    (await sql<{ id: string; status: string }>('SELECT id, status FROM payments WHERE order_id = $1', [orderId]))[0]!;
  const pendingCommands = async (orderId: string) =>
    (await sql<{ type: string }>(
      'SELECT e.type FROM outbox_events e JOIN payments p ON p.id = e.aggregate_id WHERE p.order_id = $1 AND e.published_at IS NULL',
      [orderId],
    )).map((r) => r.type);
  const lastEvent = async (orderId: string) =>
    (await sql<{ from_status: string; to_status: string; actor: string; reason: string | null }>(
      'SELECT from_status, to_status, actor, reason FROM order_events WHERE order_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1',
      [orderId],
    ))[0]!;

  describe('login and access (D-111, D-112)', () => {
    it('refuses calls without a valid login: 401, and 403 for a login with no account here', async () => {
      expect((await http().get('/admin/me').expect(401)).body.code).toBe('ADMIN_TOKEN_REQUIRED');
      expect((await http().get('/admin/me').set('Authorization', 'Bearer something-else').expect(401)).body.code).toBe('ADMIN_TOKEN_INVALID');
      expect((await http().get('/admin/me').set(as('nobody_9')).expect(403)).body.code).toBe('NO_ACCOUNT');
    });

    it('/admin/me lists the shops of the person with their role', async () => {
      const res = await http().get('/admin/me').set(as('owner_1')).expect(200);
      expect(res.body).toEqual({
        user: { id: OWNER, email: 'owner@example.com' },
        tenants: [{ id: SHOP, name: 'Sunshine Prints', role: 'OWNER' }],
      });
      expect((await http().get('/admin/me').set(as('loner_1')).expect(200)).body.tenants).toEqual([]);
    });

    it('another shop answers 404, the same as a shop that does not exist', async () => {
      expect((await http().get(shopUrl('/attention', OTHER)).set(as('owner_1')).expect(404)).body.code).toBe('TENANT_NOT_FOUND');
      await http().get(shopUrl('/attention', randomUUID())).set(as('owner_1')).expect(404);
      await http().get('/admin/tenants/not-a-uuid/attention').set(as('owner_1')).expect(404);
    });
  });

  describe('attention and order detail (D-114)', () => {
    it("shows the shop only its own orders that need a person", async () => {
      const mine = await orderIn('NEEDS_ATTENTION');
      // An order of the other shop in the same situation.
      const theirs = randomUUID();
      await sql(
        `INSERT INTO orders (id, tenant_id, printer_id, short_code, status, access_token_hash, updated_at) VALUES ($1, $2, $3, 'ZZZ9', 'NEEDS_ATTENTION', $4, now());
         `,
        [theirs, OTHER, OTHER_PRINTER, sha(theirs)],
      );
      await sql(
        `INSERT INTO payments (id, tenant_id, order_id, provider, status, amount_cents, platform_fee_cents, request_key, authorized_at, updated_at)
         VALUES (gen_random_uuid(), $1, $2, 'FAKE', 'AUTHORIZED', 100, 5, 'k', now(), now())`,
        [OTHER, theirs],
      );

      const res = await http().get(shopUrl('/attention')).set(as('staff_1')).expect(200);
      expect(res.body.awaitingDecision.orderIds).toContain(mine);
      expect(res.body.awaitingDecision.orderIds).not.toContain(theirs);
      const other = await http().get(shopUrl('/attention', OTHER)).set(as('other_1')).expect(200);
      expect(other.body.awaitingDecision).toEqual({ count: 1, orderIds: [theirs] });
    });

    it('gives the detail needed to decide: payment, print attempts and history; never another shop\'s order', async () => {
      const id = await orderIn('NEEDS_ATTENTION');
      const res = await http().get(shopUrl(`/orders/${id}`)).set(as('staff_1')).expect(200);
      expect(res.body).toMatchObject({
        id,
        status: 'NEEDS_ATTENTION',
        printer: { id: PRINTER, name: 'Front desk' },
        payment: { status: 'AUTHORIZED', settling: false },
        jobs: [{ attempt: 1, state: 'FAILED' }],
      });
      expect(res.body.history.map((h: { to: string }) => h.to)).toEqual(['DRAFT', 'QUOTED', 'QUEUED']);
      await http().get(`/admin/tenants/${OTHER}/orders/${id}`).set(as('other_1')).expect(404);
    });
  });

  describe('resolving orders (D-113)', () => {
    it('NEEDS_ATTENTION + CAPTURE: the order is COMPLETED and the money is charged through the outbox', async () => {
      const id = await orderIn('NEEDS_ATTENTION');
      expect((await resolve(id, 'CAPTURE').expect(202)).body).toEqual({ orderId: id, status: 'COMPLETED' });
      expect(await statusOf(id)).toBe('COMPLETED');
      expect(await pendingCommands(id)).toEqual(['payment.capture']);
      expect(await lastEvent(id)).toEqual({ from_status: 'NEEDS_ATTENTION', to_status: 'COMPLETED', actor: `user:${STAFF}`, reason: 'RESOLVED_CAPTURE' });
      await relay.tick();
      expect((await paymentOf(id)).status).toBe('CAPTURED');
    });

    it('NEEDS_ATTENTION + VOID: the order is CANCELLED and the hold released', async () => {
      const id = await orderIn('NEEDS_ATTENTION');
      await resolve(id, 'VOID', 'owner_1').expect(202);
      expect(await statusOf(id)).toBe('CANCELLED');
      await relay.tick();
      expect((await paymentOf(id)).status).toBe('VOIDED');
    });

    it('NEEDS_ATTENTION + REPRINT: a new print job, the money still held', async () => {
      const id = await orderIn('NEEDS_ATTENTION');
      expect((await resolve(id, 'REPRINT').expect(202)).body.status).toBe('QUEUED');
      const jobs = await sql<{ attempt: number; state: string }>('SELECT attempt, state FROM print_jobs WHERE order_id = $1 ORDER BY attempt', [id]);
      expect(jobs).toEqual([{ attempt: 1, state: 'FAILED' }, { attempt: 2, state: 'DISPATCHED' }]);
      expect((await paymentOf(id)).status).toBe('AUTHORIZED');
      expect(await pendingCommands(id)).toEqual([]);
      expect(await lastEvent(id)).toMatchObject({ from_status: 'NEEDS_ATTENTION', to_status: 'QUEUED', actor: `user:${STAFF}` });
    });

    it('REPRINT is refused when the money is no longer held: it would print for free', async () => {
      const id = await orderIn('NEEDS_ATTENTION');
      await sql(`UPDATE payments SET status = 'VOIDED' WHERE order_id = $1`, [id]);
      expect((await resolve(id, 'REPRINT').expect(409)).body.code).toBe('NO_AUTHORIZED_PAYMENT');
      expect(await statusOf(id)).toBe('NEEDS_ATTENTION');
    });

    it('PARTIAL: only the money moves, once; the order stays PARTIAL and cannot be reprinted', async () => {
      const id = await orderIn('PARTIAL');
      expect((await resolve(id, 'REPRINT').expect(409)).body.code).toBe('INVALID_ORDER_STATE');
      expect((await resolve(id, 'VOID').expect(202)).body.status).toBe('PARTIAL');
      expect(await pendingCommands(id)).toEqual(['payment.void']);
      expect(await lastEvent(id)).toMatchObject({ from_status: 'PARTIAL', to_status: 'PARTIAL', reason: 'RESOLVED_VOID' });
      // A second decision while the first is on its way.
      expect((await resolve(id, 'CAPTURE').expect(409)).body.code).toBe('ALREADY_SETTLING');
      await relay.tick();
      expect((await paymentOf(id)).status).toBe('VOIDED');
      expect((await resolve(id, 'CAPTURE').expect(409)).body.code).toBe('NO_AUTHORIZED_PAYMENT');
    });

    it('an order that does not need a person cannot be resolved; another shop\'s order is not found', async () => {
      const queued = await paidOrder();
      expect((await resolve(queued, 'CAPTURE').expect(409)).body.code).toBe('INVALID_ORDER_STATE');
      expect(await statusOf(queued)).toBe('QUEUED');
      await http().post(`/admin/tenants/${OTHER}/orders/${queued}/resolution`).set(as('other_1')).send({ action: 'VOID' }).expect(404);
      await resolve(queued, 'REFUND').expect(400);
    });
  });
});
