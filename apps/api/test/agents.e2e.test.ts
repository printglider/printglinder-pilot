import { createHash, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { startTestDatabase, type TestDatabase } from '@selfprint/db/testing';
import { cleanPdfKey } from '@selfprint/storage';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WsAgentGateway } from '../src/modules/agents/infrastructure/ws-agent-gateway.js';
import { CUSTOMER_PAYMENT_ACTOR } from '../src/modules/payments/application/pay-order.use-case.js';
import { FAKE_TOKENS } from '../src/modules/payments/infrastructure/fake-payment-gateway.js';
import { TestAgentClient } from './support/agent-client.js';
import { createTestApp, TEST_BUCKETS, type TestApp } from './support/test-app.js';

const PLAN = '01960000-0000-7000-8000-000000000001';
const SHOP = '01960000-0000-7000-8000-00000000000a';
const OTHER_SHOP = '01960000-0000-7000-8000-00000000000b';
const LOCATION = '01960000-0000-7000-8000-00000000a001';
const OTHER_LOCATION = '01960000-0000-7000-8000-00000000b001';
const AGENT = '01960000-0000-7000-8000-0000000a0001';
const OTHER_AGENT = '01960000-0000-7000-8000-0000000b0001';
const EXPIRED_AGENT = '01960000-0000-7000-8000-0000000a0002';
const SIBLING_AGENT = '01960000-0000-7000-8000-0000000a0003'; // same shop, another PC
const PRINTER = '01960000-0000-7000-8000-0000000000a1';
const OTHER_PRINTER = '01960000-0000-7000-8000-0000000000b1';
const PAIRING_CODE = 'K7MP4XQ2';
const OTHER_KEY = 'other-shop-agent-key-0123456789-abcdefghijklmnop';
const SIBLING_KEY = 'sibling-agent-key-0123456789-abcdefghijklmnopqrs';
const T0 = new Date('2027-01-20T15:00:00.000Z');
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

describe('edge agent gateway: pair -> connect -> config -> heartbeat -> jobs', () => {
  let database: TestDatabase;
  let t: TestApp;
  let gateway: WsAgentGateway;
  let wsUrl: string;
  let now = T0;
  const clients: TestAgentClient[] = [];
  let agentKey: string;

  beforeAll(async () => {
    database = await startTestDatabase(55_435);
    await database.seedThenRestrict(`
      INSERT INTO plans (id, code, name, monthly_fee_cents, fee_bps) VALUES ('${PLAN}', 'starter', 'Starter', 2900, 500);
      INSERT INTO tenants (id, name, status, plan_id, notification_email, updated_at) VALUES
        ('${SHOP}', 'Sunshine Prints', 'ACTIVE', '${PLAN}', 'a@example.com', now()),
        ('${OTHER_SHOP}', 'Other Prints', 'ACTIVE', '${PLAN}', 'b@example.com', now());
      INSERT INTO locations (id, tenant_id, name, address, city, state, zip, county) VALUES
        ('${LOCATION}', '${SHOP}', 'Brickell', '1 St', 'Miami', 'FL', '33131', 'Miami-Dade'),
        ('${OTHER_LOCATION}', '${OTHER_SHOP}', 'Doral', '2 St', 'Miami', 'FL', '33172', 'Miami-Dade');
      INSERT INTO edge_agents (id, tenant_id, location_id, name, pairing_code_hash, pairing_expires_at, key_hash) VALUES
        ('${AGENT}', '${SHOP}', '${LOCATION}', 'Front PC', '${sha(PAIRING_CODE)}', '2027-01-20T15:15:00Z', NULL),
        ('${EXPIRED_AGENT}', '${SHOP}', '${LOCATION}', 'Old PC', '${sha('EXPRD234')}', '2027-01-20T14:59:00Z', NULL),
        ('${SIBLING_AGENT}', '${SHOP}', '${LOCATION}', 'Back PC', NULL, NULL, '${sha(SIBLING_KEY)}'),
        ('${OTHER_AGENT}', '${OTHER_SHOP}', '${OTHER_LOCATION}', 'Doral PC', NULL, NULL, '${sha(OTHER_KEY)}');
      INSERT INTO printers (id, tenant_id, location_id, agent_id, name, vendor, ipp_uri, status, minimum_order_cents, updated_at) VALUES
        ('${PRINTER}', '${SHOP}', '${LOCATION}', '${AGENT}', 'Front desk', 'KYOCERA', 'ipp://10.0.0.5/ipp/print', 'ONLINE', 0, now()),
        ('${OTHER_PRINTER}', '${OTHER_SHOP}', '${OTHER_LOCATION}', '${OTHER_AGENT}', 'Doral desk', 'OTHER', 'ipp://10.0.1.5/ipp/print', 'ONLINE', 0, now());
      INSERT INTO printer_prices (id, tenant_id, printer_id, paper_size, color_mode, per_impression_cents) VALUES
        ('01960000-0000-7000-8000-0000000c0001', '${SHOP}', '${PRINTER}', 'LETTER', 'BW', 15);
    `);
    t = await createTestApp(database, {
      // Long heartbeat: the real sweep timer never fires during the run; tests call gateway.sweepOffline() themselves.
      env: { AGENT_HEARTBEAT_SECONDS: '300', AGENT_ACK_TIMEOUT_SECONDS: '10', AGENT_WS_URL: 'ws://api.test/agent/v1' },
      clock: { now: () => now },
    });
    await t.app.listen(0, '127.0.0.1');
    const { port } = t.app.getHttpServer().address() as AddressInfo;
    wsUrl = `ws://127.0.0.1:${port}/agent/v1`;
    gateway = t.app.get(WsAgentGateway);
  });

  afterAll(async () => {
    for (const c of clients) c.close();
    await t?.app.close();
    await database?.stop();
  });

  const http = () => request(t.app.getHttpServer());
  const sql = <R>(text: string, params: unknown[] = []) => database.asSuperuser((db) => db.query<R>(text, params)).then((r) => r.rows);
  async function connect(key = agentKey) {
    const client = await TestAgentClient.connect(wsUrl, key);
    clients.push(client);
    return client;
  }
  async function connectAndHello(inFlightJobs: unknown[] = []) {
    const c = await connect();
    c.hello(AGENT, inFlightJobs);
    await c.next('welcome');
    const config = await c.next('config.sync');
    c.ack(config.id);
    return c;
  }

  /** An order of the shop, QUOTED, with a clean 3-page PDF (as the doc-worker leaves it), then "paid". */
  async function paidOrder(copies = 1) {
    const created = await http().post(`/q/${t.qr(PRINTER, SHOP)}/orders`).expect(201);
    const { orderId, accessToken, shortCode } = created.body as { orderId: string; accessToken: string; shortCode: string };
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
      .send({ paperSize: 'LETTER', colorMode: 'BW', duplex: false, copies })
      .expect(200);
    await pay(orderId, accessToken).expect(202);
    const [queued] = await sql<{ id: string }>('SELECT id FROM print_jobs WHERE order_id = $1', [orderId]);
    return { orderId, accessToken, shortCode, jobId: queued!.id };
  }
  /** Pays with the fake provider (D-099): pay = print. */
  const pay = (orderId: string, accessToken: string) =>
    http()
      .post(`/orders/${orderId}/payment`)
      .auth(accessToken, { type: 'bearer' })
      .set('Idempotency-Key', randomUUID())
      .send({ sourceToken: FAKE_TOKENS.OK });
  const orderStatus = async (orderId: string) => (await sql<{ status: string }>('SELECT status FROM orders WHERE id = $1', [orderId]))[0]!.status;
  const job = async (jobId: string) =>
    (await sql<{ state: string; impressions_completed: number | null; error_code: string | null; acked_at: Date | null }>(
      'SELECT state, impressions_completed, error_code, acked_at FROM print_jobs WHERE id = $1',
      [jobId],
    ))[0]!;

  describe('pairing (POST /agent/v1/pair)', () => {
    const pair = (pairingCode: string) => http().post('/agent/v1/pair').send({ pairingCode, agentVersion: '1.0.0', hostname: 'front-pc' });

    it('refuses unknown and expired codes with the same 404', async () => {
      expect((await pair('ZZZZ2345').expect(404)).body.code).toBe('PAIRING_CODE_INVALID');
      expect((await pair('EXPRD234').expect(404)).body.code).toBe('PAIRING_CODE_INVALID');
      await pair('bad').expect(400);
    });

    it('trades a valid code for a key, once', async () => {
      const res = await pair(PAIRING_CODE).expect(201);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toEqual({ agentId: AGENT, agentKey: expect.stringMatching(/^[\w-]{43}$/), wsUrl: 'ws://api.test/agent/v1' });
      agentKey = res.body.agentKey;

      const [row] = await sql<{ key_hash: string; pairing_code_hash: string | null; agent_version: string }>(
        'SELECT key_hash, pairing_code_hash, agent_version FROM edge_agents WHERE id = $1',
        [AGENT],
      );
      expect(row).toEqual({ key_hash: sha(agentKey), pairing_code_hash: null, agent_version: '1.0.0' }); // only the hash is stored
      await pair(PAIRING_CODE).expect(404);
    });
  });

  describe('socket authentication', () => {
    it('refuses a missing, wrong or revoked key before opening the socket', async () => {
      await expect(TestAgentClient.connect(wsUrl)).rejects.toThrow('HTTP 401');
      await expect(TestAgentClient.connect(wsUrl, 'not-a-real-key')).rejects.toThrow('HTTP 401');

      const other = await connect(OTHER_KEY);
      other.close();
      await sql(`UPDATE edge_agents SET revoked_at = now() WHERE id = $1`, [OTHER_AGENT]);
      await expect(TestAgentClient.connect(wsUrl, OTHER_KEY)).rejects.toThrow('HTTP 401');
      await sql(`UPDATE edge_agents SET revoked_at = NULL WHERE id = $1`, [OTHER_AGENT]);
    });

    it('refuses other paths', async () => {
      await expect(TestAgentClient.connect(wsUrl.replace('/agent/v1', '/agent/v2'), agentKey)).rejects.toThrow('HTTP 404');
    });

    it('closes the socket if the first message is not hello, or hello names another agent', async () => {
      const a = await connect();
      a.send('heartbeat', { printers: [] });
      expect(await a.closed()).toBe(4400);

      const b = await connect();
      b.hello(OTHER_AGENT);
      expect(await b.closed()).toBe(4403);
    });

    it('a second connection with the same key replaces the first', async () => {
      const first = await connectAndHello();
      const second = await connectAndHello();
      expect(await first.closed()).toBe(4409);
      second.close();
    });
  });

  describe('hello, config and heartbeats', () => {
    it('answers hello with welcome and the printers of this agent only', async () => {
      const c = await connect();
      c.hello(AGENT);
      const welcome = await c.next('welcome');
      expect(welcome.payload).toEqual({ agentId: AGENT, heartbeatIntervalSec: 300, ackTimeoutSec: 10 });
      const config = await c.next('config.sync');
      expect(config.payload).toEqual({
        configVersion: 1,
        printers: [{ printerId: PRINTER, name: 'Front desk', vendor: 'KYOCERA', ippUri: 'ipp://10.0.0.5/ipp/print', enabled: true }],
      });
      c.close();
    });

    it('heartbeats update the printer status, only for printers of the same agent', async () => {
      const c = await connectAndHello();
      c.send('heartbeat', {
        printers: [
          { printerId: PRINTER, status: 'ERROR', reasons: ['media-empty'], queuedJobs: 0 },
          { printerId: OTHER_PRINTER, status: 'OFFLINE', reasons: [], queuedJobs: null }, // not this agent's
        ],
      });
      // Wait for the whole final state, not one column: PGlite shares one session between this test and the API
      // (D-090), so a read can land between two statements of the heartbeat's transaction (status already ERROR,
      // reasons not yet). Real Postgres never shows another connection uncommitted rows.
      await expect
        .poll(() => sql<{ id: string; status: string; status_reasons: string[] }>('SELECT id, status, status_reasons FROM printers ORDER BY id'), {
          timeout: 5000,
        })
        .toEqual([
          { id: PRINTER, status: 'ERROR', status_reasons: ['media-empty'] },
          { id: OTHER_PRINTER, status: 'ONLINE', status_reasons: [] },
        ]);

      c.send('heartbeat', { printers: [{ printerId: PRINTER, status: 'ONLINE', reasons: [], queuedJobs: 0 }] });
      await expect.poll(async () => (await sql<{ status: string }>('SELECT status FROM printers WHERE id = $1', [PRINTER]))[0]!.status, { timeout: 5000 }).toBe('ONLINE');
      c.close();
    });

    it('3 missed heartbeats put the agent printers OFFLINE; the next heartbeat brings them back', async () => {
      const c = await connectAndHello();
      const status = async () => (await sql<{ status: string }>('SELECT status FROM printers WHERE id = $1', [PRINTER]))[0]!.status;
      now = new Date(now.getTime() + 899_000); // under 3 x 300 s: still online
      await gateway.sweepOffline();
      expect(await status()).toBe('ONLINE');
      now = new Date(now.getTime() + 2_000);
      expect(await gateway.sweepOffline()).toBeGreaterThanOrEqual(1);
      expect(await status()).toBe('OFFLINE');
      // The other shop's agent never sent hello: its printer keeps the status it was created with.
      expect((await sql<{ status: string }>('SELECT status FROM printers WHERE id = $1', [OTHER_PRINTER]))[0]!.status).toBe('ONLINE');

      c.send('heartbeat', { printers: [{ printerId: PRINTER, status: 'ONLINE', reasons: [], queuedJobs: 0 }] });
      await expect.poll(async () => (await sql<{ status: string }>('SELECT status FROM printers WHERE id = $1', [PRINTER]))[0]!.status, { timeout: 5000 }).toBe('ONLINE');
      c.close();
    });
  });

  describe('print jobs', () => {
    it('a paid order is QUEUED and dispatched with a presigned URL of the clean PDF', async () => {
      const c = await connectAndHello();
      const o = await paidOrder(2);
      const dispatch = await c.next('job.dispatch');
      expect(dispatch.payload).toMatchObject({
        jobId: o.jobId,
        orderId: o.orderId,
        printerId: PRINTER,
        jobName: `SP-${o.shortCode}`,
        document: { sha256: 'c'.repeat(64), sizeBytes: 777, pageCount: 3, urlExpiresAt: '2027-01-20T15:30:01.000Z' },
        options: { paperSize: 'LETTER', colorMode: 'BW', duplex: false, copies: 2 },
        expectedImpressions: 6,
      });
      expect(dispatch.payload.document.url).toContain(`/${TEST_BUCKETS.clean}/${cleanPdfKey(SHOP, o.orderId)}?`);
      expect(await orderStatus(o.orderId)).toBe('QUEUED');
      expect(await job(o.jobId)).toMatchObject({ state: 'DISPATCHED', acked_at: null });
      c.ack(dispatch.id);
      await c.ackOf(c.send('job.rejected', { jobId: o.jobId, reason: 'CANCELLED' })); // close it for the next tests
      c.close();
    });

    it('happy path: accepted -> printing -> completed; the order follows, duplicates change nothing', async () => {
      const c = await connectAndHello();
      const o = await paidOrder();
      const dispatch = await c.next('job.dispatch');
      c.ack(dispatch.id);

      await c.ackOf(c.send('job.accepted', { jobId: o.jobId }));
      expect(await job(o.jobId)).toMatchObject({ state: 'RECEIVED', acked_at: expect.any(Date) });
      expect(await orderStatus(o.orderId)).toBe('QUEUED');

      await c.ackOf(c.send('job.progress', { jobId: o.jobId, state: 'PRINTING', ippJobId: 41, impressionsCompleted: 1 }));
      expect(await orderStatus(o.orderId)).toBe('PRINTING');

      const completedId = c.send('job.completed', { jobId: o.jobId, ippJobId: 41, impressionsCompleted: 3 });
      await c.ackOf(completedId);
      expect(await orderStatus(o.orderId)).toBe('COMPLETED');
      expect(await job(o.jobId)).toMatchObject({ state: 'DONE', impressions_completed: 3 });

      // The same message again (lost ack): acked again, applied once.
      c.send('job.completed', { jobId: o.jobId, ippJobId: 41, impressionsCompleted: 3 }, completedId);
      await c.ackOf(completedId);
      const history = await sql<{ from_status: string; to_status: string; actor: string }>(
        `SELECT from_status, to_status, actor FROM order_events WHERE order_id = $1 ORDER BY created_at, id`,
        [o.orderId],
      );
      expect(history.slice(-3)).toEqual([
        { from_status: 'QUOTED', to_status: 'QUEUED', actor: CUSTOMER_PAYMENT_ACTOR },
        { from_status: 'QUEUED', to_status: 'PRINTING', actor: `agent:${AGENT}` },
        { from_status: 'PRINTING', to_status: 'COMPLETED', actor: `agent:${AGENT}` },
      ]);
      c.close();
    });

    it('fewer impressions -> PARTIAL; unknown outcome or rejection -> NEEDS_ATTENTION', async () => {
      const c = await connectAndHello();
      const partial = await paidOrder();
      c.ack((await c.next('job.dispatch')).id);
      await c.ackOf(c.send('job.completed', { jobId: partial.jobId, ippJobId: 1, impressionsCompleted: 2 }));
      expect(await orderStatus(partial.orderId)).toBe('PARTIAL');

      const jam = await paidOrder();
      c.ack((await c.next('job.dispatch')).id);
      await c.ackOf(c.send('job.progress', { jobId: jam.jobId, state: 'SUBMITTED', ippJobId: 2, impressionsCompleted: null }));
      await c.ackOf(
        c.send('job.failed', { jobId: jam.jobId, outcome: 'UNKNOWN', impressionsCompleted: null, errorCode: 'media-jam' }),
      );
      expect(await orderStatus(jam.orderId)).toBe('NEEDS_ATTENTION');
      expect(await job(jam.jobId)).toMatchObject({ state: 'UNKNOWN', error_code: 'media-jam' });

      const rejected = await paidOrder();
      c.ack((await c.next('job.dispatch')).id);
      await c.ackOf(c.send('job.rejected', { jobId: rejected.jobId, reason: 'CHECKSUM_MISMATCH' }));
      expect(await orderStatus(rejected.orderId)).toBe('NEEDS_ATTENTION');
      expect(await job(rejected.jobId)).toMatchObject({ state: 'REJECTED', error_code: 'CHECKSUM_MISMATCH' });
      c.close();
    });

    it('resends an unacked job.dispatch with the same id after the ack timeout', async () => {
      const c = await connectAndHello();
      const o = await paidOrder();
      const first = await c.next('job.dispatch');
      now = new Date(now.getTime() + 9_000);
      await gateway.tick();
      now = new Date(now.getTime() + 2_000);
      await gateway.tick();
      const again = await c.next('job.dispatch');
      expect(again.id).toBe(first.id);
      expect(again.payload.jobId).toBe(o.jobId);
      c.ack(again.id);
      await c.ackOf(c.send('job.rejected', { jobId: o.jobId, reason: 'CANCELLED' })); // close it for the next tests
      c.close();
    });

    it('after a reconnect: resends jobs never accepted; an accepted job the agent forgot becomes NEEDS_ATTENTION', async () => {
      const c1 = await connectAndHello();
      const neverAccepted = await paidOrder();
      await c1.next('job.dispatch'); // lost: no ack, no job.accepted
      const forgotten = await paidOrder();
      c1.ack((await c1.next('job.dispatch')).id);
      await c1.ackOf(c1.send('job.accepted', { jobId: forgotten.jobId }));
      const kept = await paidOrder();
      c1.ack((await c1.next('job.dispatch')).id);
      await c1.ackOf(c1.send('job.accepted', { jobId: kept.jobId }));
      c1.close();
      await c1.closed();

      // The agent comes back knowing only `kept` (e.g. it lost part of its disk).
      const c2 = await connectAndHello([{ jobId: kept.jobId, state: 'DOWNLOADING', impressionsCompleted: null }]);
      const resent = await c2.next('job.dispatch');
      expect(resent.payload.jobId).toBe(neverAccepted.jobId);
      c2.ack(resent.id);
      await expect.poll(() => orderStatus(forgotten.orderId), { timeout: 5000 }).toBe('NEEDS_ATTENTION');
      expect(await job(forgotten.jobId)).toMatchObject({ state: 'UNKNOWN', error_code: 'AGENT_LOST_JOB' });
      expect(await orderStatus(kept.orderId)).toBe('QUEUED'); // waits for its result
      expect(await orderStatus(neverAccepted.orderId)).toBe('QUEUED');

      for (const j of [neverAccepted, kept]) await c2.ackOf(c2.send('job.rejected', { jobId: j.jobId, reason: 'CANCELLED' }));
      c2.close();
    });

    it('an agent cannot report on jobs of another agent or shop', async () => {
      const mine = await connectAndHello();
      const o = await paidOrder();
      mine.ack((await mine.next('job.dispatch')).id);

      // Another shop (RLS stops it) and another connector of the same shop (the agent filter stops it).
      for (const [key, agentId] of [[OTHER_KEY, OTHER_AGENT], [SIBLING_KEY, SIBLING_AGENT]] as const) {
        const intruder = await connect(key);
        intruder.hello(agentId);
        intruder.ack((await intruder.next('config.sync')).id);
        await intruder.ackOf(intruder.send('job.completed', { jobId: o.jobId, ippJobId: 1, impressionsCompleted: 3 })); // acked, ignored
        expect(await orderStatus(o.orderId)).toBe('QUEUED');
        expect(await job(o.jobId)).toMatchObject({ state: 'DISPATCHED' });
        intruder.close();
      }
      await mine.ackOf(mine.send('job.rejected', { jobId: o.jobId, reason: 'CANCELLED' }));
      mine.close();
    });

    it('an order already queued cannot be queued again by a second payment', async () => {
      const o = await paidOrder();
      const again = await pay(o.orderId, o.accessToken).expect(409);
      expect(again.body.code).toBe('INVALID_ORDER_STATE');
      expect(await sql('SELECT id FROM print_jobs WHERE order_id = $1', [o.orderId])).toHaveLength(1);
      await http().post(`/orders/${o.orderId}/payment`).set('Idempotency-Key', randomUUID()).send({ sourceToken: FAKE_TOKENS.OK }).expect(401);
      const c = await connectAndHello();
      c.ack((await c.next('job.dispatch')).id);
      await c.ackOf(c.send('job.rejected', { jobId: o.jobId, reason: 'CANCELLED' }));
      c.close();
    });
  });
});
