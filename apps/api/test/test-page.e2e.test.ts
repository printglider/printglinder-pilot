import { createHash, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { AdminOrderResponse, TestPageResponse } from '@selfprint/api-contract';
import { startTestDatabase, type TestDatabase } from '@selfprint/db/testing';
import { cleanPdfKey } from '@selfprint/storage';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fakeAdminToken } from '../src/modules/admin/infrastructure/fake-admin-identity.js';
import { TestAgentClient } from './support/agent-client.js';
import { createTestApp, TEST_BUCKETS, type TestApp } from './support/test-app.js';

const PLAN = '019a0000-0000-7000-8000-000000000001';
const SHOP = '019a0000-0000-7000-8000-00000000000a';
const OTHER = '019a0000-0000-7000-8000-00000000000b';
const LOCATION = '019a0000-0000-7000-8000-00000000a001';
const OTHER_LOCATION = '019a0000-0000-7000-8000-00000000b001';
const AGENT = '019a0000-0000-7000-8000-0000000a0001';
const OTHER_AGENT = '019a0000-0000-7000-8000-0000000b0001';
const PRINTER = '019a0000-0000-7000-8000-0000000000a1'; // linked, ONLINE, priced for Letter in black and white only
const UNLINKED = '019a0000-0000-7000-8000-0000000000a2'; // created in the admin, never linked to a device
const OTHER_PRINTER = '019a0000-0000-7000-8000-0000000000b1'; // Gulf Copies' printer, ready to print
const OWNER = '019a0000-0000-7000-8000-0000000d0001';
const AGENT_KEY = 'front-pc-agent-key-0123456789-abcdefghijklmnopqrs';
const sha = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');

/**
 * D-149: a free test page from the admin. It travels as an ordinary job of a test order, so the connector needs
 * nothing new, and it asks what a customer's order asks: a printer that takes orders and a price for that paper.
 */
describe('test page from the admin (D-149)', () => {
  let database: TestDatabase;
  let t: TestApp;
  let wsUrl: string;
  const clients: TestAgentClient[] = [];

  beforeAll(async () => {
    database = await startTestDatabase(55_443);
    await database.seedThenRestrict(`
      INSERT INTO plans (id, code, name, monthly_fee_cents, fee_bps) VALUES ('${PLAN}', 'starter', 'Starter', 2900, 500);
      INSERT INTO tenants (id, name, status, plan_id, notification_email, updated_at) VALUES
        ('${SHOP}', 'Sunshine Prints', 'ONBOARDING', '${PLAN}', 'a@example.com', now()),
        ('${OTHER}', 'Gulf Copies', 'ACTIVE', '${PLAN}', 'b@example.com', now());
      INSERT INTO locations (id, tenant_id, name, address, city, state, zip, county) VALUES
        ('${LOCATION}', '${SHOP}', 'Brickell', '1 St', 'Miami', 'FL', '33131', 'Miami-Dade'),
        ('${OTHER_LOCATION}', '${OTHER}', 'Tampa', '2 St', 'Tampa', 'FL', '33602', 'Hillsborough');
      INSERT INTO edge_agents (id, tenant_id, location_id, name, key_hash) VALUES
        ('${AGENT}', '${SHOP}', '${LOCATION}', 'Front PC', '${sha(AGENT_KEY)}'),
        ('${OTHER_AGENT}', '${OTHER}', '${OTHER_LOCATION}', 'Tampa PC', '${sha('other-key')}');
      INSERT INTO printers (id, tenant_id, location_id, agent_id, name, vendor, ipp_uri, status, minimum_order_cents, updated_at) VALUES
        ('${PRINTER}', '${SHOP}', '${LOCATION}', '${AGENT}', 'Front desk', 'KYOCERA', 'ipp://10.0.0.5/ipp/print', 'ONLINE', 0, now()),
        ('${UNLINKED}', '${SHOP}', '${LOCATION}', NULL, 'Back office', 'OTHER', NULL, 'OFFLINE', 0, now()),
        ('${OTHER_PRINTER}', '${OTHER}', '${OTHER_LOCATION}', '${OTHER_AGENT}', 'Tampa desk', 'KYOCERA', 'ipp://10.1.0.5/ipp/print', 'ONLINE', 0, now());
      INSERT INTO printer_prices (id, tenant_id, printer_id, paper_size, color_mode, per_impression_cents) VALUES
        ('019a0000-0000-7000-8000-0000000c0001', '${SHOP}', '${PRINTER}', 'LETTER', 'BW', 15),
        ('019a0000-0000-7000-8000-0000000c0002', '${SHOP}', '${UNLINKED}', 'LETTER', 'BW', 15),
        ('019a0000-0000-7000-8000-0000000c0003', '${OTHER}', '${OTHER_PRINTER}', 'LETTER', 'BW', 20);
      INSERT INTO users (id, auth_provider_id, email) VALUES
        ('${OWNER}', 'owner_1', 'owner@example.com'),
        ('019a0000-0000-7000-8000-0000000d0002', 'staff_1', 'staff@example.com'),
        ('019a0000-0000-7000-8000-0000000d0003', 'other_1', 'other@example.com');
      INSERT INTO memberships (id, tenant_id, user_id, role) VALUES
        (gen_random_uuid(), '${SHOP}', '${OWNER}', 'OWNER'),
        (gen_random_uuid(), '${SHOP}', '019a0000-0000-7000-8000-0000000d0002', 'STAFF'),
        (gen_random_uuid(), '${OTHER}', '019a0000-0000-7000-8000-0000000d0003', 'OWNER');
    `);
    t = await createTestApp(database, {
      // The gateway's timers never fire during the run: the printers stay as seeded unless a test changes them.
      env: { AGENT_HEARTBEAT_SECONDS: '300', AGENT_ACK_TIMEOUT_SECONDS: '120' },
      clock: { now: () => new Date('2027-01-15T15:00:00.000Z') },
    });
    await t.app.listen(0, '127.0.0.1');
    const { port } = t.app.getHttpServer().address() as AddressInfo;
    wsUrl = `ws://127.0.0.1:${port}/agent/v1`;
  });

  afterAll(async () => {
    for (const c of clients) c.close();
    await t?.app.close();
    await database?.stop();
  });

  const http = () => request(t.app.getHttpServer());
  const sql = <R>(text: string, params: unknown[] = []) => database.asSuperuser((db) => db.query<R>(text, params)).then((r) => r.rows);
  const as = (authProviderId: string) => ({ Authorization: `Bearer ${fakeAdminToken(authProviderId)}` });
  const testPage = (printerId: string, body: object, user = 'owner_1') =>
    http().post(`/admin/tenants/${SHOP}/printers/${printerId}/test-page`).set(as(user)).send(body);
  const letterBw = { paperSize: 'LETTER', colorMode: 'BW' };
  const testOrders = async () => (await sql<{ n: number }>('SELECT count(*)::int AS n FROM orders WHERE is_test'))[0]!.n;

  let front: TestAgentClient;
  let first: TestPageResponse;

  it('prints a test page: the connector gets an ordinary job of a free test order', async () => {
    front = await TestAgentClient.connect(wsUrl, AGENT_KEY);
    clients.push(front);
    front.hello(AGENT);
    await front.next('welcome');
    front.ack((await front.next('config.sync')).id);

    // The shop is still setting up (ONBOARDING): it can test its printer before it opens.
    first = (await testPage(PRINTER, letterBw).expect(202)).body as TestPageResponse;
    const dispatch = await front.next('job.dispatch');
    front.ack(dispatch.id);
    expect(dispatch.payload).toMatchObject({
      orderId: first.orderId,
      printerId: PRINTER,
      jobName: `SP-${first.shortCode}`,
      options: { paperSize: 'LETTER', colorMode: 'BW', duplex: false, copies: 1 },
      expectedImpressions: 1,
      document: { pageCount: 1 },
    });

    // What the connector downloads is the PDF stored in the clean bucket at the order's key, and it checks its hash.
    const pdf = t.storage.objects.get(`${TEST_BUCKETS.clean}/${cleanPdfKey(SHOP, first.orderId)}`);
    expect(pdf).toBeDefined();
    expect(dispatch.payload.document).toMatchObject({ sizeBytes: pdf!.byteLength, sha256: sha(pdf!) });
    expect(Buffer.from(pdf!).toString('latin1')).toContain(`(Code: ${first.shortCode})`);

    const [order] = await sql('SELECT status, is_test, total_cents FROM orders WHERE id = $1', [first.orderId]);
    expect(order).toEqual({ status: 'QUEUED', is_test: true, total_cents: null });
  });

  it('the connector reports as for any order: the test order completes and no money moves', async () => {
    const [job] = await sql<{ id: string }>('SELECT id FROM print_jobs WHERE order_id = $1', [first.orderId]);
    await front.ackOf(front.send('job.accepted', { jobId: job!.id }));
    await front.ackOf(front.send('job.completed', { jobId: job!.id, ippJobId: 7, impressionsCompleted: 1 }));

    const order = (await http().get(`/admin/tenants/${SHOP}/orders/${first.orderId}`).set(as('owner_1')).expect(200))
      .body as AdminOrderResponse;
    expect(order).toMatchObject({ status: 'COMPLETED', isTest: true, totalCents: null, payment: null });
    expect(order.jobs).toMatchObject([{ attempt: 1, state: 'DONE', impressionsCompleted: 1 }]);
    expect(order.history[0]).toMatchObject({ from: null, to: 'QUEUED', actor: `user:${OWNER}`, reason: 'TEST_PAGE' });
    expect(await sql('SELECT id FROM payments')).toEqual([]);
    expect(await sql('SELECT id FROM outbox_events')).toEqual([]);
  });

  it('STAFF may print one too, as they may reprint (D-115)', async () => {
    const page = (await testPage(PRINTER, letterBw, 'staff_1').expect(202)).body as TestPageResponse;
    const dispatch = await front.next('job.dispatch');
    front.ack(dispatch.id);
    expect(dispatch.payload.orderId).toBe(page.orderId);
    expect(page.shortCode).not.toBe(first.shortCode);
  });

  it('refuses a paper and color the printer has no price for', async () => {
    expect((await testPage(PRINTER, { paperSize: 'LETTER', colorMode: 'COLOR' }).expect(422)).body.code).toBe('PRICE_NOT_CONFIGURED');
    expect((await testPage(PRINTER, { paperSize: 'LEGAL', colorMode: 'BW' }).expect(422)).body.code).toBe('PRICE_NOT_CONFIGURED');
  });

  it('refuses a printer that cannot take orders: not linked, disabled, offline or in error', async () => {
    expect((await testPage(UNLINKED, letterBw).expect(409)).body.code).toBe('PRINTER_NOT_ACCEPTING_ORDERS');
    for (const change of ['enabled = false', "status = 'OFFLINE'", "status = 'ERROR'"]) {
      await sql(`UPDATE printers SET ${change} WHERE id = $1`, [PRINTER]);
      expect((await testPage(PRINTER, letterBw).expect(409)).body.code).toBe('PRINTER_NOT_ACCEPTING_ORDERS');
      await sql("UPDATE printers SET enabled = true, status = 'ONLINE' WHERE id = $1", [PRINTER]);
    }
    expect(await testOrders()).toBe(2); // the two that printed; a refusal creates nothing
  });

  it("never prints on another shop's printer, even with its id in the address", async () => {
    expect((await testPage(OTHER_PRINTER, letterBw).expect(404)).body.code).toBe('PRINTER_NOT_FOUND');
    expect((await testPage(randomUUID(), letterBw).expect(404)).body.code).toBe('PRINTER_NOT_FOUND');
    expect(await sql('SELECT id FROM orders WHERE printer_id = $1', [OTHER_PRINTER])).toEqual([]);
    expect(await sql('SELECT id FROM print_jobs WHERE agent_id = $1', [OTHER_AGENT])).toEqual([]);
    // Someone who is not a member of the shop gets the same 404 as for any route of the shop (D-053).
    expect((await testPage(PRINTER, letterBw, 'other_1').expect(404)).body.code).toBe('TENANT_NOT_FOUND');
    expect(await testOrders()).toBe(2);
  });

  it('checks the body, the address and the login', async () => {
    for (const body of [{}, { paperSize: 'A4', colorMode: 'BW' }, { ...letterBw, copies: 2 }]) {
      expect((await testPage(PRINTER, body).expect(400)).body.code).toBe('VALIDATION_FAILED');
    }
    expect((await testPage('not-a-uuid', letterBw).expect(400)).body.code).toBe('VALIDATION_FAILED');
    await http().post(`/admin/tenants/${SHOP}/printers/${PRINTER}/test-page`).send(letterBw).expect(401);
    expect(await testOrders()).toBe(2);
  });
});
