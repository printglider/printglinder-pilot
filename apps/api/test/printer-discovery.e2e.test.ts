import { createHash, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { PrinterDiscoveryResponse, PrinterResponse } from '@selfprint/api-contract';
import { startTestDatabase, type TestDatabase } from '@selfprint/db/testing';
import { cleanPdfKey } from '@selfprint/storage';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fakeAdminToken } from '../src/modules/admin/infrastructure/fake-admin-identity.js';
import { WsAgentGateway } from '../src/modules/agents/infrastructure/ws-agent-gateway.js';
import { FAKE_TOKENS } from '../src/modules/payments/infrastructure/fake-payment-gateway.js';
import { TestAgentClient } from './support/agent-client.js';
import { createTestApp, type TestApp } from './support/test-app.js';

const PLAN = '019a0000-0000-7000-8000-000000000001';
const SHOP = '019a0000-0000-7000-8000-00000000000a';
const OTHER = '019a0000-0000-7000-8000-00000000000b';
const LOCATION = '019a0000-0000-7000-8000-00000000a001';
const OTHER_LOCATION = '019a0000-0000-7000-8000-00000000b001';
const AGENT = '019a0000-0000-7000-8000-0000000a0001';
const LATE_AGENT = '019a0000-0000-7000-8000-0000000a0002'; // paired, but its PC is off at first
const REVOKED_AGENT = '019a0000-0000-7000-8000-0000000a0003';
const OTHER_AGENT = '019a0000-0000-7000-8000-0000000b0001';
const PRINTER = '019a0000-0000-7000-8000-0000000000a1';
const AGENT_KEY = 'front-pc-agent-key-0123456789-abcdefghijklmnopqrs';
const LATE_KEY = 'late-pc-agent-key-0123456789-abcdefghijklmnopqrs';
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

// What the connector finds on the LAN (PROTOCOL.md §8): the shop's printer, by its address, and a new one.
const FRONT_UUID = '6f1c2a10-1111-4abc-8def-0123456789ab';
const NEW_UUID = 'A1B2C3D4-0000-4000-8000-00000000C300'; // printers may answer in upper case
const FRONT_DEVICE = {
  uri: 'ipp://10.0.0.5/ipp/print',
  deviceUuid: FRONT_UUID,
  name: 'Kyocera TASKalfa 2554ci',
  makeAndModel: 'Kyocera TASKalfa 2554ci',
  host: 'taskalfa-2554ci.local',
  state: 'IDLE',
  acceptsPdf: true,
  color: true,
  duplex: true,
} as const;
const NEW_DEVICE = {
  uri: 'ipps://10.0.0.7:631/ipp/print',
  deviceUuid: NEW_UUID,
  name: 'bizhub C300i',
  makeAndModel: 'KONICA MINOLTA bizhub C300i',
  host: 'bizhub-c300i.local',
  state: 'PROCESSING',
  acceptsPdf: null,
  color: true,
  duplex: null,
} as const;

/**
 * Block 8 (D-129 to D-134): the admin asks a connector which printers it sees, the connector answers, and the owner
 * links one to a printer of the shop with the printer PATCH. Only a linked printer takes orders.
 */
describe('printer discovery and linking (block 8)', () => {
  let database: TestDatabase;
  let t: TestApp;
  let gateway: WsAgentGateway;
  let wsUrl: string;
  let now = new Date('2027-01-15T15:00:00.000Z');
  const clients: TestAgentClient[] = [];

  beforeAll(async () => {
    database = await startTestDatabase(55_442);
    await database.seedThenRestrict(`
      INSERT INTO plans (id, code, name, monthly_fee_cents, fee_bps) VALUES ('${PLAN}', 'starter', 'Starter', 2900, 500);
      INSERT INTO tenants (id, name, status, plan_id, notification_email, updated_at) VALUES
        ('${SHOP}', 'Sunshine Prints', 'ACTIVE', '${PLAN}', 'a@example.com', now()),
        ('${OTHER}', 'Gulf Copies', 'ACTIVE', '${PLAN}', 'b@example.com', now());
      INSERT INTO locations (id, tenant_id, name, address, city, state, zip, county) VALUES
        ('${LOCATION}', '${SHOP}', 'Brickell', '1 St', 'Miami', 'FL', '33131', 'Miami-Dade'),
        ('${OTHER_LOCATION}', '${OTHER}', 'Tampa', '2 St', 'Tampa', 'FL', '33602', 'Hillsborough');
      INSERT INTO edge_agents (id, tenant_id, location_id, name, key_hash, revoked_at) VALUES
        ('${AGENT}', '${SHOP}', '${LOCATION}', 'Front PC', '${sha(AGENT_KEY)}', NULL),
        ('${LATE_AGENT}', '${SHOP}', '${LOCATION}', 'Back PC', '${sha(LATE_KEY)}', NULL),
        ('${REVOKED_AGENT}', '${SHOP}', '${LOCATION}', 'Old PC', NULL, now()),
        ('${OTHER_AGENT}', '${OTHER}', '${OTHER_LOCATION}', 'Tampa PC', '${sha('other-key')}', NULL);
      INSERT INTO printers (id, tenant_id, location_id, agent_id, name, vendor, ipp_uri, status, minimum_order_cents, updated_at) VALUES
        ('${PRINTER}', '${SHOP}', '${LOCATION}', '${AGENT}', 'Front desk', 'KYOCERA', 'ipp://10.0.0.5/ipp/print', 'ONLINE', 0, now());
      INSERT INTO printer_prices (id, tenant_id, printer_id, paper_size, color_mode, per_impression_cents) VALUES
        ('019a0000-0000-7000-8000-0000000c0001', '${SHOP}', '${PRINTER}', 'LETTER', 'BW', 15);
      INSERT INTO users (id, auth_provider_id, email) VALUES
        ('019a0000-0000-7000-8000-0000000d0001', 'owner_1', 'owner@example.com'),
        ('019a0000-0000-7000-8000-0000000d0002', 'staff_1', 'staff@example.com'),
        ('019a0000-0000-7000-8000-0000000d0003', 'other_1', 'other@example.com');
      INSERT INTO memberships (id, tenant_id, user_id, role) VALUES
        (gen_random_uuid(), '${SHOP}', '019a0000-0000-7000-8000-0000000d0001', 'OWNER'),
        (gen_random_uuid(), '${SHOP}', '019a0000-0000-7000-8000-0000000d0002', 'STAFF'),
        (gen_random_uuid(), '${OTHER}', '019a0000-0000-7000-8000-0000000d0003', 'OWNER');
    `);
    t = await createTestApp(database, {
      // The gateway's timers never fire during the run: tests call gateway.tick() themselves. A connector is online
      // while seen within 3 heartbeats (15 min); a search expires after 60 s. The clock moves only when a test says so.
      env: { AGENT_HEARTBEAT_SECONDS: '300', AGENT_ACK_TIMEOUT_SECONDS: '120' },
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
  const as = (authProviderId: string) => ({ Authorization: `Bearer ${fakeAdminToken(authProviderId)}` });
  const url = (path: string, tenant = SHOP) => `/admin/tenants/${tenant}${path}`;
  const discovery = (agentId: string) => `/agents/${agentId}/discovery`;
  const owner = {
    get: (path: string) => http().get(url(path)).set(as('owner_1')),
    post: (path: string, body?: object) => {
      const req = http().post(url(path)).set(as('owner_1'));
      return body === undefined ? req : req.send(body);
    },
    patch: (path: string, body: object) => http().patch(url(path)).set(as('owner_1')).send(body),
  };
  const search = async (agentId: string) => (await owner.get(discovery(agentId)).expect(200)).body as PrinterDiscoveryResponse;
  const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();

  /** A connector that said hello and acked its first config.sync. */
  async function connected(agentId: string, key: string) {
    const client = await TestAgentClient.connect(wsUrl, key);
    clients.push(client);
    client.hello(agentId);
    await client.next('welcome');
    client.ack((await client.next('config.sync')).id);
    return client;
  }

  let front: TestAgentClient;
  let firstSearch: string;
  let colorCorner: string;
  let order: { orderId: string; accessToken: string };

  describe('who can search, and with which connector (D-132)', () => {
    it('only an OWNER starts a search; STAFF read it; another shop’s connector does not exist', async () => {
      expect((await http().post(url(discovery(AGENT))).set(as('staff_1')).send({}).expect(403)).body.code).toBe('OWNER_ONLY');
      expect((await http().get(url(discovery(AGENT))).set(as('staff_1')).expect(404)).body.code).toBe('DISCOVERY_NOT_FOUND');
      expect((await owner.post(discovery(OTHER_AGENT), {}).expect(404)).body.code).toBe('AGENT_NOT_FOUND');
      expect((await owner.get(discovery(OTHER_AGENT)).expect(404)).body.code).toBe('AGENT_NOT_FOUND');
      expect((await owner.post(discovery(randomUUID()), {}).expect(404)).body.code).toBe('AGENT_NOT_FOUND');
    });

    it('a connector that is revoked or not seen for three heartbeats cannot search: the shop would wait for nothing', async () => {
      // Never seen.
      expect((await owner.post(discovery(LATE_AGENT), {}).expect(409)).body.code).toBe('AGENT_OFFLINE');
      // Seen 16 minutes ago: three heartbeats of 5 minutes missed.
      await sql('UPDATE edge_agents SET last_seen_at = $2::timestamptz WHERE id = $1', [LATE_AGENT, minutesAgo(16)]);
      expect((await owner.post(discovery(LATE_AGENT), {}).expect(409)).body.code).toBe('AGENT_OFFLINE');
      expect((await owner.post(discovery(REVOKED_AGENT), {}).expect(409)).body.code).toBe('AGENT_REVOKED');
      // Nothing was stored for them.
      const rows = await sql<{ discovery_id: string | null }>('SELECT discovery_id FROM edge_agents WHERE id = ANY($1::uuid[])', [[LATE_AGENT, REVOKED_AGENT]]);
      expect(rows.map((r) => r.discovery_id)).toEqual([null, null]);

      const agents = (await owner.get('/agents').expect(200)).body as { id: string; online: boolean }[];
      expect(Object.fromEntries(agents.map((a) => [a.id, a.online]))).toEqual({ [AGENT]: false, [LATE_AGENT]: false, [REVOKED_AGENT]: false });
    });

    it('accepts a host name or an address to probe, and nothing else', async () => {
      front = await connected(AGENT, AGENT_KEY);
      for (const probe of [['http://10.0.0.9/'], ['10.0.0.9; rm -rf'], Array.from({ length: 11 }, (_, i) => `10.0.0.${i + 1}`), ['']]) {
        expect((await owner.post(discovery(AGENT), { probe }).expect(400)).body.code).toBe('VALIDATION_FAILED');
      }
      expect((await owner.post(discovery(AGENT), { probe: [], extra: true }).expect(400)).body.code).toBe('VALIDATION_FAILED');
      // A 400 starts nothing.
      expect((await sql<{ discovery_id: string | null }>('SELECT discovery_id FROM edge_agents WHERE id = $1', [AGENT]))[0]!.discovery_id).toBeNull();
    });
  });

  describe('a search (D-132, D-133)', () => {
    it('reaches a connector on this instance at once; a second request returns the running search', async () => {
      const res = await owner.post(discovery(AGENT), { probe: [' 10.0.0.9 ', 'ipp://192.168.1.20:631/ipp/print'] }).expect(202);
      const started = res.body as PrinterDiscoveryResponse;
      expect(res.headers['cache-control']).toBe('no-store');
      expect(started).toEqual({
        discoveryId: expect.any(String),
        agentId: AGENT,
        status: 'PENDING',
        probe: ['10.0.0.9', 'ipp://192.168.1.20:631/ipp/print'],
        requestedAt: now.toISOString(),
        deliveredAt: null,
        discoveredAt: null,
        expiresAt: new Date(now.getTime() + 60_000).toISOString(),
        printers: [],
        unreachable: [],
      });
      firstSearch = started.discoveryId;

      const sent = await front.next('printers.discover');
      expect(sent.payload).toEqual({ discoveryId: firstSearch, probe: ['10.0.0.9', 'ipp://192.168.1.20:631/ipp/print'] });
      front.ack(sent.id);
      await expect.poll(async () => (await search(AGENT)).deliveredAt, { timeout: 5000 }).toBe(now.toISOString());

      // The owner clicks again: same search, same probes, nothing new sent.
      const again = (await owner.post(discovery(AGENT)).expect(202)).body as PrinterDiscoveryResponse;
      expect(again).toMatchObject({ discoveryId: firstSearch, status: 'PENDING', probe: ['10.0.0.9', 'ipp://192.168.1.20:631/ipp/print'] });
      await gateway.tick();
      expect(front.received.filter((m) => m.type === 'printers.discover')).toEqual([]);
    });

    it('keeps the first answer, and shows each printer found next to the printer of the shop it is linked to', async () => {
      const answer = front.send('printers.discovered', {
        discoveryId: firstSearch,
        printers: [FRONT_DEVICE, NEW_DEVICE],
        unreachable: ['ipp://192.168.1.20:631/ipp/print'],
      });
      await front.ackOf(answer);

      const done = await search(AGENT);
      expect(done).toMatchObject({ discoveryId: firstSearch, status: 'DONE', discoveredAt: now.toISOString(), unreachable: ['ipp://192.168.1.20:631/ipp/print'] });
      expect(done.printers).toEqual([
        // Linked by its address: the printer was set up by hand, without a uuid.
        { ...FRONT_DEVICE, linkedPrinter: { id: PRINTER, name: 'Front desk' } },
        // Stored in lower case, as Postgres stores a uuid.
        { ...NEW_DEVICE, deviceUuid: NEW_UUID.toLowerCase(), linkedPrinter: null },
      ]);

      // A second answer to the same search (a retry after a reconnect, say) changes nothing.
      await front.ackOf(front.send('printers.discovered', { discoveryId: firstSearch, printers: [], unreachable: [] }));
      expect((await search(AGENT)).printers).toHaveLength(2);
      // STAFF see it too: they help the owner at the counter.
      expect((await http().get(url(discovery(AGENT))).set(as('staff_1')).expect(200)).body).toEqual(await search(AGENT));
    });

    it('expires when nobody answers within 60 s; a late answer is ignored and the owner can search again', async () => {
      const second = ((await owner.post(discovery(AGENT), {}).expect(202)).body as PrinterDiscoveryResponse).discoveryId;
      expect(second).not.toBe(firstSearch);
      const sent = await front.next('printers.discover');
      expect(sent.payload).toEqual({ discoveryId: second, probe: [] });
      front.ack(sent.id);

      now = new Date(now.getTime() + 61_000);
      expect(await search(AGENT)).toMatchObject({ discoveryId: second, status: 'EXPIRED', discoveredAt: null, printers: [] });

      await front.ackOf(front.send('printers.discovered', { discoveryId: second, printers: [FRONT_DEVICE], unreachable: [] }));
      expect(await search(AGENT)).toMatchObject({ discoveryId: second, status: 'EXPIRED', printers: [] });

      // An answer to an older search never overwrites the current one either.
      const third = ((await owner.post(discovery(AGENT)).expect(202)).body as PrinterDiscoveryResponse).discoveryId;
      front.ack((await front.next('printers.discover')).id);
      await front.ackOf(front.send('printers.discovered', { discoveryId: firstSearch, printers: [FRONT_DEVICE], unreachable: [] }));
      expect(await search(AGENT)).toMatchObject({ discoveryId: third, status: 'PENDING', printers: [] });

      await front.ackOf(front.send('printers.discovered', { discoveryId: third, printers: [FRONT_DEVICE, NEW_DEVICE], unreachable: [] }));
      expect((await search(AGENT)).status).toBe('DONE');
    });

    it('a search stored by another instance reaches the connector on this instance’s next tick', async () => {
      const fromElsewhere = randomUUID();
      await sql(
        `UPDATE edge_agents SET discovery_id = $2, discovery_probe = '{}', discovery_requested_at = $3::timestamptz,
           discovery_sent_at = NULL, discovered_at = NULL, discovery_result = NULL WHERE id = $1`,
        [AGENT, fromElsewhere, now.toISOString()],
      );
      expect(front.received.filter((m) => m.type === 'printers.discover')).toEqual([]);

      await gateway.tick();
      const sent = await front.next('printers.discover');
      expect(sent.payload.discoveryId).toBe(fromElsewhere);
      front.ack(sent.id);
      await expect.poll(async () => (await search(AGENT)).deliveredAt, { timeout: 5000 }).toBe(now.toISOString());

      // Once sent, later ticks leave it alone.
      await gateway.tick();
      expect(front.received.filter((m) => m.type === 'printers.discover')).toEqual([]);
      await front.ackOf(front.send('printers.discovered', { discoveryId: fromElsewhere, printers: [FRONT_DEVICE, NEW_DEVICE], unreachable: [] }));
    });

    it('a connector that connects after the request gets it right after hello', async () => {
      await sql('UPDATE edge_agents SET last_seen_at = $2::timestamptz WHERE id = $1', [LATE_AGENT, minutesAgo(14)]);
      const pending = ((await owner.post(discovery(LATE_AGENT), {}).expect(202)).body as PrinterDiscoveryResponse).discoveryId;

      const late = await TestAgentClient.connect(wsUrl, LATE_KEY);
      clients.push(late);
      late.hello(LATE_AGENT);
      await late.next('welcome');
      const sent = await late.next('printers.discover');
      expect(sent.payload.discoveryId).toBe(pending);
      late.ack(sent.id);

      const agents = (await owner.get('/agents').expect(200)).body as { id: string; online: boolean }[];
      expect(Object.fromEntries(agents.map((a) => [a.id, a.online]))).toEqual({ [AGENT]: true, [LATE_AGENT]: true, [REVOKED_AGENT]: false });
    });
  });

  describe('linking a printer to a device (D-131, D-134)', () => {
    it('a printer can start without a device: OFFLINE, not linked, and not sent to any connector', async () => {
      const res = await owner.post('/printers', { locationId: LOCATION, name: 'Color corner', vendor: 'KONICA_MINOLTA' }).expect(201);
      const created = res.body as PrinterResponse;
      expect(created).toMatchObject({ agent: null, ippUri: null, deviceUuid: null, linked: false, status: 'OFFLINE', statusReasons: ['not-linked'] });
      colorCorner = created.id;
    });

    it('links a discovered device with the printer PATCH: config.sync carries its deviceUuid', async () => {
      const res = await owner.patch(`/printers/${colorCorner}`, { agentId: AGENT, ippUri: NEW_DEVICE.uri, deviceUuid: NEW_UUID }).expect(200);
      expect(res.body).toMatchObject({
        agent: { id: AGENT, name: 'Front PC' },
        ippUri: NEW_DEVICE.uri,
        deviceUuid: NEW_UUID.toLowerCase(),
        linked: true,
        // Until the connector's heartbeat says how the device is.
        status: 'OFFLINE',
        statusReasons: ['link-changed'],
      });

      const sync = await front.next('config.sync');
      expect(sync.payload.printers).toEqual([
        expect.objectContaining({ printerId: PRINTER, ippUri: 'ipp://10.0.0.5/ipp/print' }),
        expect.objectContaining({ printerId: colorCorner, ippUri: NEW_DEVICE.uri, deviceUuid: NEW_UUID.toLowerCase() }),
      ]);
      expect(sync.payload.printers[0]).not.toHaveProperty('deviceUuid');
      front.ack(sync.id);

      front.send('heartbeat', { printers: [{ printerId: colorCorner, status: 'ONLINE', reasons: [], queuedJobs: 0 }] });
      await expect.poll(async () => (await sql<{ status: string }>('SELECT status FROM printers WHERE id = $1', [colorCorner]))[0]!.status, { timeout: 5000 }).toBe('ONLINE');

      // The search now shows the device next to its printer.
      expect((await search(AGENT)).printers.map((p) => p.linkedPrinter)).toEqual([
        { id: PRINTER, name: 'Front desk' },
        { id: colorCorner, name: 'Color corner' },
      ]);
    });

    it('a device belongs to one printer of a shop at most: 409 DEVICE_ALREADY_LINKED', async () => {
      const taken = await owner.patch(`/printers/${PRINTER}`, { ippUri: 'ipp://10.0.0.5/ipp/print', deviceUuid: NEW_UUID.toLowerCase() }).expect(409);
      expect(taken.body.code).toBe('DEVICE_ALREADY_LINKED');
      const twice = await owner
        .post('/printers', { locationId: LOCATION, agentId: AGENT, name: 'Copy', vendor: 'OTHER', ippUri: 'ipps://10.0.0.8/ipp/print', deviceUuid: NEW_UUID })
        .expect(409);
      expect(twice.body.code).toBe('DEVICE_ALREADY_LINKED');
      // A uuid alone means nothing: it travels with the address it was read from.
      expect((await owner.patch(`/printers/${PRINTER}`, { deviceUuid: FRONT_UUID }).expect(400)).body.code).toBe('VALIDATION_FAILED');
      expect((await sql<{ device_uuid: string | null }>('SELECT device_uuid FROM printers WHERE id = $1', [PRINTER]))[0]!.device_uuid).toBeNull();

      // Another shop may own the same model with the same uuid (or lie about it): unique per shop only.
      await http()
        .post(url('/printers', OTHER))
        .set(as('other_1'))
        .send({ locationId: OTHER_LOCATION, agentId: OTHER_AGENT, name: 'Tampa', vendor: 'OTHER', ippUri: NEW_DEVICE.uri, deviceUuid: NEW_UUID })
        .expect(201);
    });

    it('a printer without a device takes no orders and leaves config.sync', async () => {
      const qrVersion = (await sql<{ qr_version: number }>('SELECT qr_version FROM printers WHERE id = $1', [colorCorner]))[0]!.qr_version;
      const token = t.qr(colorCorner, SHOP, qrVersion);
      expect((await http().get(`/q/${token}`).expect(200)).body.printer).toMatchObject({ status: 'ONLINE', acceptingOrders: true });

      const res = await owner.patch(`/printers/${colorCorner}`, { ippUri: null }).expect(200);
      expect(res.body).toMatchObject({ agent: { id: AGENT }, ippUri: null, deviceUuid: null, linked: false, status: 'OFFLINE', statusReasons: ['not-linked'] });
      const sync = await front.next('config.sync');
      expect(sync.payload.printers.map((p) => p.printerId)).toEqual([PRINTER]);
      front.ack(sync.id);

      // Even if its row said ONLINE (an old heartbeat, a hand edit), nothing could print it.
      await sql(`UPDATE printers SET status = 'ONLINE' WHERE id = $1`, [colorCorner]);
      expect((await http().get(`/q/${token}`).expect(200)).body.printer).toMatchObject({ status: 'ONLINE', acceptingOrders: false });
      expect((await http().post(`/q/${token}/orders`).expect(409)).body.code).toBe('PRINTER_NOT_ACCEPTING_ORDERS');
      // The connector's heartbeat cannot bring it back either: it is not one of its printers any more.
      await sql(`UPDATE printers SET status = 'OFFLINE' WHERE id = $1`, [colorCorner]);
      front.send('heartbeat', { printers: [{ printerId: colorCorner, status: 'ONLINE', reasons: [], queuedJobs: 0 }] });
      // A session handles its messages in order: once this answer (to no search, so ignored) is acked, so was the heartbeat.
      await front.ackOf(front.send('printers.discovered', { discoveryId: randomUUID(), printers: [], unreachable: [] }));
      expect((await sql<{ status: string }>('SELECT status FROM printers WHERE id = $1', [colorCorner]))[0]!.status).toBe('OFFLINE');
    });

    it('an order whose printer lost its device before payment is refused before charging', async () => {
      const qrVersion = (await sql<{ qr_version: number }>('SELECT qr_version FROM printers WHERE id = $1', [PRINTER]))[0]!.qr_version;
      const created = await http().post(`/q/${t.qr(PRINTER, SHOP, qrVersion)}/orders`).expect(201);
      order = created.body as { orderId: string; accessToken: string };
      const { orderId, accessToken } = order;
      await sql(
        `WITH d AS (
           INSERT INTO documents (id, tenant_id, order_id, original_filename, declared_mime_type, size_bytes, quarantine_key, clean_key, clean_size_bytes, sha256, page_count, scan_status)
           VALUES (gen_random_uuid(), $1, $2, 'a.pdf', 'application/pdf', 900, 'q/x', $3, 777, repeat('c', 64), 3, 'CLEAN')
         )
         UPDATE orders SET status = 'READY', version = version + 1 WHERE id = $2`,
        [SHOP, orderId, cleanPdfKey(SHOP, orderId)],
      );
      await http().put(`/orders/${orderId}/options`).auth(accessToken, { type: 'bearer' }).send({ paperSize: 'LETTER', colorMode: 'BW', duplex: false, copies: 1 }).expect(200);

      await owner.patch(`/printers/${PRINTER}`, { ippUri: null }).expect(200);
      front.ack((await front.next('config.sync')).id);

      const paid = await http()
        .post(`/orders/${orderId}/payment`)
        .auth(accessToken, { type: 'bearer' })
        .set('Idempotency-Key', randomUUID())
        .send({ sourceToken: FAKE_TOKENS.OK })
        .expect(409);
      expect(paid.body.code).toBe('PRINTER_NOT_ACCEPTING_ORDERS');
      expect(await sql('SELECT id FROM payments WHERE order_id = $1', [orderId])).toEqual([]);
      expect(await sql('SELECT id FROM print_jobs WHERE order_id = $1', [orderId])).toEqual([]);
    });

    it('once linked again the order can be paid; a printer with unfinished jobs keeps its device (409 PRINTER_HAS_OPEN_JOBS)', async () => {
      await owner.patch(`/printers/${PRINTER}`, { ippUri: FRONT_DEVICE.uri }).expect(200);
      front.ack((await front.next('config.sync')).id);
      front.send('heartbeat', { printers: [{ printerId: PRINTER, status: 'ONLINE', reasons: [], queuedJobs: 0 }] });
      await expect.poll(async () => (await sql<{ status: string }>('SELECT status FROM printers WHERE id = $1', [PRINTER]))[0]!.status, { timeout: 5000 }).toBe('ONLINE');

      await http()
        .post(`/orders/${order.orderId}/payment`)
        .auth(order.accessToken, { type: 'bearer' })
        .set('Idempotency-Key', randomUUID())
        .send({ sourceToken: FAKE_TOKENS.OK })
        .expect(202);
      front.ack((await front.next('job.dispatch')).id);

      // Its connector would no longer know the printer of the job it is printing.
      const unlink = await owner.patch(`/printers/${PRINTER}`, { ippUri: null }).expect(409);
      expect(unlink.body.code).toBe('PRINTER_HAS_OPEN_JOBS');
      expect((await sql<{ ipp_uri: string | null }>('SELECT ipp_uri FROM printers WHERE id = $1', [PRINTER]))[0]!.ipp_uri).toBe(FRONT_DEVICE.uri);
      // Other changes are still allowed (D-117).
      await owner.patch(`/printers/${PRINTER}`, { name: 'Front desk B/W' }).expect(200);
    });
  });
});
