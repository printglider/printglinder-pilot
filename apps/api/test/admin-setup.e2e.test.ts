import { createHash, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { startTestDatabase, type TestDatabase } from '@selfprint/db/testing';
import { cleanPdfKey } from '@selfprint/storage';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fakeAdminToken } from '../src/modules/admin/infrastructure/fake-admin-identity.js';
import { WsAgentGateway } from '../src/modules/agents/infrastructure/ws-agent-gateway.js';
import { FAKE_TOKENS } from '../src/modules/payments/infrastructure/fake-payment-gateway.js';
import { TestAgentClient } from './support/agent-client.js';
import { createTestApp, type TestApp } from './support/test-app.js';

const PLAN = '01980000-0000-7000-8000-000000000001';
const SHOP = '01980000-0000-7000-8000-00000000000a';
const OTHER = '01980000-0000-7000-8000-00000000000b';
const LOCATION = '01980000-0000-7000-8000-00000000a001';
const FAR_LOCATION = '01980000-0000-7000-8000-00000000a002'; // same shop, another store
const OTHER_LOCATION = '01980000-0000-7000-8000-00000000b001';
const AGENT = '01980000-0000-7000-8000-0000000a0001';
const SIBLING_AGENT = '01980000-0000-7000-8000-0000000a0002'; // same location, another PC
const FAR_AGENT = '01980000-0000-7000-8000-0000000a0003';
const OTHER_AGENT = '01980000-0000-7000-8000-0000000b0001';
const PRINTER = '01980000-0000-7000-8000-0000000000a1';
const OTHER_PRINTER = '01980000-0000-7000-8000-0000000000b1';
const OWNER = '01980000-0000-7000-8000-0000000d0001';
const AGENT_KEY = 'front-pc-agent-key-0123456789-abcdefghijklmnopqrs';
const SIBLING_KEY = 'back-pc-agent-key-0123456789-abcdefghijklmnopqrstu';
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

describe('admin API (block 6b): roles, shop, locations, printers, prices, QR and connectors', () => {
  let database: TestDatabase;
  let t: TestApp;
  let gateway: WsAgentGateway;
  let wsUrl: string;
  const clients: TestAgentClient[] = [];

  beforeAll(async () => {
    database = await startTestDatabase(55_439);
    await database.seedThenRestrict(`
      INSERT INTO plans (id, code, name, monthly_fee_cents, fee_bps) VALUES ('${PLAN}', 'starter', 'Starter', 2900, 500);
      INSERT INTO tenants (id, name, status, plan_id, notification_email, updated_at) VALUES
        ('${SHOP}', 'Sunshine Prints', 'ACTIVE', '${PLAN}', 'a@example.com', now()),
        ('${OTHER}', 'Gulf Copies', 'ACTIVE', '${PLAN}', 'b@example.com', now());
      INSERT INTO locations (id, tenant_id, name, address, city, state, zip, county) VALUES
        ('${LOCATION}', '${SHOP}', 'Brickell', '1 St', 'Miami', 'FL', '33131', 'Miami-Dade'),
        ('${FAR_LOCATION}', '${SHOP}', 'Doral', '3 St', 'Miami', 'FL', '33172', 'Miami-Dade'),
        ('${OTHER_LOCATION}', '${OTHER}', 'Tampa', '2 St', 'Tampa', 'FL', '33602', 'Hillsborough');
      INSERT INTO edge_agents (id, tenant_id, location_id, name, key_hash) VALUES
        ('${AGENT}', '${SHOP}', '${LOCATION}', 'Front PC', '${sha(AGENT_KEY)}'),
        ('${SIBLING_AGENT}', '${SHOP}', '${LOCATION}', 'Back PC', '${sha(SIBLING_KEY)}'),
        ('${FAR_AGENT}', '${SHOP}', '${FAR_LOCATION}', 'Doral PC', '${sha('far-key')}'),
        ('${OTHER_AGENT}', '${OTHER}', '${OTHER_LOCATION}', 'Tampa PC', '${sha('other-key')}');
      INSERT INTO printers (id, tenant_id, location_id, agent_id, name, vendor, ipp_uri, status, minimum_order_cents, updated_at) VALUES
        ('${PRINTER}', '${SHOP}', '${LOCATION}', '${AGENT}', 'Front desk', 'KYOCERA', 'ipp://10.0.0.5/ipp/print', 'ONLINE', 0, now()),
        ('${OTHER_PRINTER}', '${OTHER}', '${OTHER_LOCATION}', '${OTHER_AGENT}', 'Back room', 'KYOCERA', 'ipp://10.0.1.6/ipp/print', 'ONLINE', 0, now());
      INSERT INTO printer_prices (id, tenant_id, printer_id, paper_size, color_mode, per_impression_cents) VALUES
        ('01980000-0000-7000-8000-0000000c0001', '${SHOP}', '${PRINTER}', 'LETTER', 'BW', 15);
      INSERT INTO users (id, auth_provider_id, email) VALUES
        ('${OWNER}', 'owner_1', 'owner@example.com'),
        ('01980000-0000-7000-8000-0000000d0002', 'staff_1', 'staff@example.com'),
        ('01980000-0000-7000-8000-0000000d0003', 'other_1', 'other@example.com');
      INSERT INTO memberships (id, tenant_id, user_id, role) VALUES
        (gen_random_uuid(), '${SHOP}', '${OWNER}', 'OWNER'),
        (gen_random_uuid(), '${SHOP}', '01980000-0000-7000-8000-0000000d0002', 'STAFF'),
        (gen_random_uuid(), '${OTHER}', '01980000-0000-7000-8000-0000000d0003', 'OWNER');
    `);
    t = await createTestApp(database, {
      // The gateway's timers never fire during the run: tests call gateway.tick() themselves.
      env: { AGENT_HEARTBEAT_SECONDS: '300', AGENT_ACK_TIMEOUT_SECONDS: '120' },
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
  const owner = {
    get: (path: string, tenant?: string) => http().get(url(path, tenant)).set(as(tenant === OTHER ? 'other_1' : 'owner_1')),
    post: (path: string, body: object = {}, tenant?: string) => http().post(url(path, tenant)).set(as(tenant === OTHER ? 'other_1' : 'owner_1')).send(body),
    patch: (path: string, body: object, tenant?: string) => http().patch(url(path, tenant)).set(as(tenant === OTHER ? 'other_1' : 'owner_1')).send(body),
    put: (path: string, body: object) => http().put(url(path)).set(as('owner_1')).send(body),
  };
  const configVersion = async (agentId: string) =>
    (await sql<{ config_version: number }>('SELECT config_version FROM edge_agents WHERE id = $1', [agentId]))[0]!.config_version;

  /** A connector that said hello and acked its first config.sync. */
  async function connected(agentId: string, key: string) {
    const client = await TestAgentClient.connect(wsUrl, key);
    clients.push(client);
    client.hello(agentId);
    await client.next('welcome');
    client.ack((await client.next('config.sync')).id);
    return client;
  }

  /** An order of SHOP on PRINTER, paid (AUTHORIZED) and queued: a print job DISPATCHED to the printer's connector. */
  async function paidOrder() {
    const [{ qr_version: qrVersion }] = (await sql<{ qr_version: number }>('SELECT qr_version FROM printers WHERE id = $1', [PRINTER])) as [{ qr_version: number }];
    const created = await http().post(`/q/${t.qr(PRINTER, SHOP, qrVersion)}/orders`).expect(201);
    const { orderId, accessToken } = created.body as { orderId: string; accessToken: string };
    await sql(
      `WITH d AS (
         INSERT INTO documents (id, tenant_id, order_id, original_filename, declared_mime_type, size_bytes, quarantine_key, clean_key, clean_size_bytes, sha256, page_count, scan_status)
         VALUES (gen_random_uuid(), $1, $2, 'a.pdf', 'application/pdf', 900, 'q/x', $3, 777, repeat('c', 64), 3, 'CLEAN')
       )
       UPDATE orders SET status = 'READY', version = version + 1 WHERE id = $2`,
      [SHOP, orderId, cleanPdfKey(SHOP, orderId)],
    );
    await http().put(`/orders/${orderId}/options`).auth(accessToken, { type: 'bearer' }).send({ paperSize: 'LETTER', colorMode: 'BW', duplex: false, copies: 1 }).expect(200);
    await http()
      .post(`/orders/${orderId}/payment`)
      .auth(accessToken, { type: 'bearer' })
      .set('Idempotency-Key', randomUUID())
      .send({ sourceToken: FAKE_TOKENS.OK })
      .expect(202);
    const [job] = await sql<{ id: string }>('SELECT id FROM print_jobs WHERE order_id = $1', [orderId]);
    return { orderId, jobId: job!.id };
  }

  const newPrinter = (fields: object = {}) => ({
    locationId: LOCATION,
    agentId: AGENT,
    name: 'Color corner',
    vendor: 'KONICA_MINOLTA',
    ippUri: 'ipp://10.0.0.7:631/ipp/print',
    ...fields,
  });
  const priceList = { minimumOrderCents: 100, prices: [{ paperSize: 'LETTER', colorMode: 'BW', perImpressionCents: 15 }] };

  describe('roles (D-115)', () => {
    it('STAFF reads everything a shop has, the QR included', async () => {
      for (const path of ['', '/locations', '/printers', `/printers/${PRINTER}`, `/printers/${PRINTER}/qr`, '/agents']) {
        await http().get(url(path)).set(as('staff_1')).expect(200);
      }
    });

    it('only the OWNER changes the shop, its locations, printers, prices, QR and connectors: STAFF get 403 OWNER_ONLY', async () => {
      // Valid bodies: without the role check each of these would succeed, so the test proves the check exists.
      const writes = [
        http().patch(url('')).send({ name: 'Renamed' }),
        http().post(url('/locations')).send({ name: 'Wynwood', address: '4 St', city: 'Miami', state: 'FL', zip: '33127', county: 'Miami-Dade' }),
        http().patch(url(`/locations/${LOCATION}`)).send({ name: 'Renamed' }),
        http().post(url('/printers')).send(newPrinter()),
        http().patch(url(`/printers/${PRINTER}`)).send({ name: 'Renamed' }),
        http().put(url(`/printers/${PRINTER}/prices`)).send(priceList),
        http().post(url(`/printers/${PRINTER}/qr/reissue`)),
        http().post(url('/agents')).send({ locationId: LOCATION, name: 'New PC' }),
        http().post(url(`/agents/${FAR_AGENT}/pairing-code`)),
        http().post(url(`/agents/${FAR_AGENT}/revoke`)),
      ];
      for (const write of writes) expect((await write.set(as('staff_1')).expect(403)).body.code).toBe('OWNER_ONLY');
      expect(await configVersion(AGENT)).toBe(1);
      expect((await sql<{ revoked_at: Date | null }>('SELECT revoked_at FROM edge_agents WHERE id = $1', [FAR_AGENT]))[0]!.revoked_at).toBeNull();
    });

    it("another shop's owner gets 404 for this shop, and never reaches its rows through ids", async () => {
      expect((await owner.get('/printers', SHOP).set(as('other_1')).expect(404)).body.code).toBe('TENANT_NOT_FOUND');
      // From their own shop, naming this shop's ids: RLS hides them, so they do not exist.
      expect((await owner.get(`/printers/${PRINTER}`, OTHER).expect(404)).body.code).toBe('PRINTER_NOT_FOUND');
      expect((await owner.get(`/printers/${PRINTER}/qr`, OTHER).expect(404)).body.code).toBe('PRINTER_NOT_FOUND');
      expect((await owner.patch(`/printers/${PRINTER}`, { name: 'Mine now' }, OTHER).expect(404)).body.code).toBe('PRINTER_NOT_FOUND');
      expect((await owner.post(`/agents/${AGENT}/revoke`, {}, OTHER).expect(404)).body.code).toBe('AGENT_NOT_FOUND');
      expect((await owner.post('/printers', newPrinter({ agentId: null }), OTHER).expect(422)).body.code).toBe('LOCATION_NOT_FOUND');
      expect((await owner.post('/printers', newPrinter({ locationId: OTHER_LOCATION }), OTHER).expect(422)).body.code).toBe('AGENT_NOT_FOUND');
      expect((await owner.post('/agents', { locationId: LOCATION, name: 'Spy PC' }, OTHER).expect(422)).body.code).toBe('LOCATION_NOT_FOUND');
      const lists = await Promise.all(['/printers', '/agents', '/locations'].map((p) => owner.get(p, OTHER).expect(200)));
      expect(lists.flatMap((r) => (r.body as { id: string }[]).map((x) => x.id))).toEqual([OTHER_PRINTER, OTHER_AGENT, OTHER_LOCATION]);
      expect((await sql<{ name: string }>('SELECT name FROM printers WHERE id = $1', [PRINTER]))[0]!.name).toBe('Front desk');
    });
  });

  describe('shop and locations (D-116)', () => {
    it('shows the shop and lets the owner change its name and notification email, nothing else', async () => {
      expect((await owner.get('').expect(200)).body).toEqual({
        id: SHOP,
        name: 'Sunshine Prints',
        status: 'ACTIVE',
        notificationEmail: 'a@example.com',
        plan: { code: 'starter', name: 'Starter' },
      });
      const res = await owner.patch('', { name: '  Sunshine Prints Miami ', notificationEmail: 'ops@example.com' }).expect(200);
      expect(res.body).toMatchObject({ name: 'Sunshine Prints Miami', notificationEmail: 'ops@example.com', status: 'ACTIVE' });

      await owner.patch('', {}).expect(400);
      await owner.patch('', { notificationEmail: 'not-an-email' }).expect(400);
      // Status, plan and commission are the platform's.
      await owner.patch('', { status: 'ACTIVE' }).expect(400);
      await owner.patch('', { feeBpsOverride: 0 }).expect(400);
    });

    it('creates and changes locations, validating what the tax depends on', async () => {
      const created = await owner
        .post('/locations', { name: 'Wynwood', address: '4 NW 2nd Ave', city: 'Miami', state: 'FL', zip: '33127', county: 'Miami-Dade' })
        .expect(201);
      expect(created.body).toMatchObject({ name: 'Wynwood', state: 'FL', timezone: 'America/New_York' });
      const id = (created.body as { id: string }).id;

      const changed = await owner.patch(`/locations/${id}`, { zip: '33127-1234', timezone: 'America/Chicago' }).expect(200);
      expect(changed.body).toMatchObject({ id, zip: '33127-1234', timezone: 'America/Chicago', name: 'Wynwood' });
      expect((await owner.get('/locations').expect(200)).body.map((l: { id: string }) => l.id)).toEqual([LOCATION, FAR_LOCATION, id]);

      const base = { name: 'X', address: 'Y', city: 'Z', state: 'FL', zip: '33127', county: 'C' };
      await owner.post('/locations', { ...base, state: 'Florida' }).expect(400);
      await owner.post('/locations', { ...base, zip: '3312' }).expect(400);
      await owner.post('/locations', { ...base, timezone: 'Mars/Olympus' }).expect(400);
      await owner.patch(`/locations/${id}`, { tenantId: OTHER }).expect(400);
      expect((await owner.patch(`/locations/${OTHER_LOCATION}`, { name: 'Mine' }).expect(404)).body.code).toBe('LOCATION_NOT_FOUND');
    });
  });

  describe('printers and config.sync (D-117)', () => {
    let front: TestAgentClient;
    let colorPrinter: string;

    beforeAll(async () => {
      front = await connected(AGENT, AGENT_KEY);
    });

    it('a new printer starts OFFLINE and its connector gets the new printer list at once', async () => {
      const res = await owner.post('/printers', newPrinter()).expect(201);
      colorPrinter = (res.body as { id: string }).id;
      expect(res.body).toMatchObject({
        name: 'Color corner',
        vendor: 'KONICA_MINOLTA',
        model: null,
        enabled: true,
        status: 'OFFLINE',
        location: { id: LOCATION, name: 'Brickell' },
        agent: { id: AGENT, name: 'Front PC' },
        qrVersion: 1,
        minimumOrderCents: 0,
        maxPages: 200,
        maxCopies: 50,
        prices: [],
      });

      const sync = await front.next('config.sync');
      expect(sync.payload.configVersion).toBe(2);
      expect(sync.payload.printers.map((p) => p.printerId)).toEqual([PRINTER, colorPrinter]);
      front.ack(sync.id);
    });

    it('refuses connectors the printer cannot use, and malformed printers', async () => {
      const code = async (body: object) => (await owner.post('/printers', newPrinter(body)).expect(422)).body.code as string;
      expect(await code({ agentId: FAR_AGENT })).toBe('AGENT_IN_OTHER_LOCATION');
      expect(await code({ agentId: randomUUID() })).toBe('AGENT_NOT_FOUND');
      expect(await code({ locationId: randomUUID() })).toBe('LOCATION_NOT_FOUND');
      await owner.post('/printers', newPrinter({ ippUri: 'http://10.0.0.7/print' })).expect(400);
      await owner.post('/printers', newPrinter({ maxCopies: 101 })).expect(400);
      await owner.post('/printers', newPrinter({ status: 'ONLINE' })).expect(400);
      expect(await configVersion(AGENT)).toBe(2);
    });

    it('a change the connector sees syncs it; a limit it does not see does not', async () => {
      await owner.patch(`/printers/${colorPrinter}`, { maxPages: 300 }).expect(200);
      expect(await configVersion(AGENT)).toBe(2);

      const res = await owner.patch(`/printers/${colorPrinter}`, { ippUri: 'ipp://10.0.0.8:631/ipp/print', model: 'bizhub C300i' }).expect(200);
      expect(res.body).toMatchObject({ ippUri: 'ipp://10.0.0.8:631/ipp/print', model: 'bizhub C300i', maxPages: 300 });
      const sync = await front.next('config.sync');
      expect(sync.payload.configVersion).toBe(3);
      expect(sync.payload.printers.find((p) => p.printerId === colorPrinter)?.ippUri).toBe('ipp://10.0.0.8:631/ipp/print');
      front.ack(sync.id);
      await owner.patch(`/printers/${colorPrinter}`, {}).expect(400);
      expect((await owner.patch(`/printers/${randomUUID()}`, { name: 'Ghost' }).expect(404)).body.code).toBe('PRINTER_NOT_FOUND');
    });

    it('moving a printer to another connector syncs both', async () => {
      const back = await connected(SIBLING_AGENT, SIBLING_KEY);
      await owner.patch(`/printers/${colorPrinter}`, { agentId: SIBLING_AGENT }).expect(200);

      const lost = await front.next('config.sync');
      expect(lost.payload.printers.map((p) => p.printerId)).toEqual([PRINTER]);
      front.ack(lost.id);
      const gained = await back.next('config.sync');
      expect(gained.payload.printers.map((p) => p.printerId)).toEqual([colorPrinter]);
      back.ack(gained.id);
    });

    it('a printer change decided on another API instance reaches the connector on the next tick', async () => {
      // As if another instance had changed a printer: the version went up, but nobody told this gateway.
      await sql('UPDATE edge_agents SET config_version = config_version + 1 WHERE id = $1', [AGENT]);
      const version = await configVersion(AGENT);
      await gateway.tick();
      const sync = await front.next('config.sync');
      expect(sync.payload.configVersion).toBe(version);
      front.ack(sync.id);
      // Nothing changed since: the next tick sends nothing.
      await gateway.tick();
      await expect(front.next('config.sync', 300)).rejects.toThrow(/no config.sync/);
    });

    it('a printer with unfinished jobs cannot change connector: 409', async () => {
      await paidOrder(); // a job DISPATCHED to AGENT on PRINTER
      expect((await owner.patch(`/printers/${PRINTER}`, { agentId: SIBLING_AGENT }).expect(409)).body.code).toBe('PRINTER_HAS_OPEN_JOBS');
      expect((await owner.patch(`/printers/${PRINTER}`, { agentId: null }).expect(409)).body.code).toBe('PRINTER_HAS_OPEN_JOBS');
      // Its other fields can still change.
      await owner.patch(`/printers/${PRINTER}`, { name: 'Front desk (B/W)' }).expect(200);
      front.ack((await front.next('config.sync')).id);
    });
  });

  describe('prices (D-120)', () => {
    it('replaces the whole list and the minimum order; the checkout sees it at once', async () => {
      const res = await owner
        .put(`/printers/${PRINTER}/prices`, {
          minimumOrderCents: 200,
          prices: [
            { paperSize: 'LETTER', colorMode: 'COLOR', perImpressionCents: 60 },
            { paperSize: 'LETTER', colorMode: 'BW', perImpressionCents: 12 },
          ],
        })
        .expect(200);
      expect(res.body).toMatchObject({
        minimumOrderCents: 200,
        prices: [
          { paperSize: 'LETTER', colorMode: 'BW', perImpressionCents: 12 },
          { paperSize: 'LETTER', colorMode: 'COLOR', perImpressionCents: 60 },
        ],
      });
      const [{ qr_version: v }] = (await sql<{ qr_version: number }>('SELECT qr_version FROM printers WHERE id = $1', [PRINTER])) as [{ qr_version: number }];
      const checkout = await http().get(`/q/${t.qr(PRINTER, SHOP, v)}`).expect(200);
      expect(checkout.body.pricing.minimumOrderCents).toBe(200);
      expect(checkout.body.pricing.perImpressionCents).toEqual(
        expect.arrayContaining([
          { paperSize: 'LETTER', colorMode: 'BW', cents: 12 },
          { paperSize: 'LETTER', colorMode: 'COLOR', cents: 60 },
        ]),
      );
      expect(checkout.body.pricing.perImpressionCents).toHaveLength(2);
    });

    it('refuses free printing, typos, repeated combinations and an empty list', async () => {
      const put = (body: object) => owner.put(`/printers/${PRINTER}/prices`, { ...priceList, ...body }).expect(400);
      await put({ prices: [{ paperSize: 'LETTER', colorMode: 'BW', perImpressionCents: 0 }] });
      await put({ prices: [{ paperSize: 'LETTER', colorMode: 'BW', perImpressionCents: 1500 }] });
      await put({ prices: [{ paperSize: 'LETTER', colorMode: 'BW', perImpressionCents: 12.5 }] });
      await put({ prices: [priceList.prices[0], priceList.prices[0]] });
      await put({ prices: [] });
      await put({ minimumOrderCents: 2600 });
      expect((await owner.put(`/printers/${OTHER_PRINTER}/prices`, priceList).expect(404)).body.code).toBe('PRINTER_NOT_FOUND');
      expect((await sql('SELECT 1 FROM printer_prices WHERE printer_id = $1', [PRINTER])).length).toBe(2);
    });
  });

  describe('QR (D-119)', () => {
    it('gives the checkout URL of the sticker, the same one every time', async () => {
      const first = await http().get(url(`/printers/${PRINTER}/qr`)).set(as('staff_1')).expect(200);
      expect(first.body).toEqual({ printerId: PRINTER, qrVersion: 1, token: expect.any(String), url: expect.stringMatching(/^http:\/\/localhost:3001\/q\/v1\./) });
      expect(first.body.url).toBe(`http://localhost:3001/q/${first.body.token}`);
      expect((await owner.get(`/printers/${PRINTER}/qr`).expect(200)).body.token).toBe(first.body.token);
      await http().get(`/q/${first.body.token}`).expect(200);
    });

    it('reissuing invalidates every sticker printed so far', async () => {
      const old = (await owner.get(`/printers/${PRINTER}/qr`).expect(200)).body.token as string;
      const res = await owner.post(`/printers/${PRINTER}/qr/reissue`).expect(200);
      expect(res.body.qrVersion).toBe(2);
      expect((await http().get(`/q/${old}`).expect(404)).body.code).toBe('QR_REVOKED');
      await http().get(`/q/${res.body.token}`).expect(200);
      expect((await owner.post(`/printers/${OTHER_PRINTER}/qr/reissue`).expect(404)).body.code).toBe('PRINTER_NOT_FOUND');
    });
  });

  describe('connectors (D-118)', () => {
    const pair = (pairingCode: string) => http().post('/agent/v1/pair').send({ pairingCode, agentVersion: '1.0.0', hostname: 'pc' });

    it('adds a connector with a one-time code that pairs it', async () => {
      const res = await owner.post('/agents', { locationId: FAR_LOCATION, name: 'Doral back PC' }).expect(201);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toEqual({ agentId: expect.any(String), pairingCode: expect.stringMatching(/^[A-HJ-NP-Z2-9]{8}$/), expiresAt: expect.any(String) });
      const { agentId, pairingCode } = res.body as { agentId: string; pairingCode: string };
      const status = async () => ((await owner.get('/agents').expect(200)).body as { id: string; status: string }[]).find((a) => a.id === agentId)!.status;

      expect(await status()).toBe('WAITING_FOR_PAIRING');
      expect((await pair(pairingCode).expect(201)).body.agentId).toBe(agentId);
      expect(await status()).toBe('PAIRED');
      await pair(pairingCode).expect(404); // single use
    });

    it('a new pairing code cuts the installed connector off at once (4401) and pairs the new one', async () => {
      const created = (await owner.post('/agents', { locationId: LOCATION, name: 'Counter PC' }).expect(201)).body as { agentId: string; pairingCode: string };
      const { agentKey } = (await pair(created.pairingCode).expect(201)).body as { agentKey: string };
      const installed = await connected(created.agentId, agentKey);

      const res = await owner.post(`/agents/${created.agentId}/pairing-code`).expect(201);
      expect(await installed.closed()).toBe(4401);
      await expect(TestAgentClient.connect(wsUrl, agentKey)).rejects.toThrow('HTTP 401');
      const repaired = (await pair(res.body.pairingCode).expect(201)).body as { agentKey: string };
      await connected(created.agentId, repaired.agentKey);
    });

    it('revoking: socket closed, printers without connector, unfinished jobs to a person', async () => {
      const front = await connected(AGENT, AGENT_KEY); // replaces the session of the printers block
      const [{ id: jobId, order_id: orderId }] = (await sql<{ id: string; order_id: string }>(
        `SELECT id, order_id FROM print_jobs WHERE agent_id = $1 AND state = 'DISPATCHED'`,
        [AGENT],
      )) as [{ id: string; order_id: string }];

      const res = await owner.post(`/agents/${AGENT}/revoke`).expect(200);
      expect(res.body).toEqual({ agentId: AGENT, revokedAt: expect.any(String), detachedPrinters: 1, unfinishedJobs: 1 });
      expect(await front.closed()).toBe(4401);
      await expect(TestAgentClient.connect(wsUrl, AGENT_KEY)).rejects.toThrow('HTTP 401');

      expect((await sql('SELECT agent_id, status, status_reasons FROM printers WHERE id = $1', [PRINTER]))[0]).toEqual({
        agent_id: null,
        status: 'OFFLINE',
        status_reasons: ['agent-revoked'],
      });
      expect((await sql('SELECT state, error_code FROM print_jobs WHERE id = $1', [jobId]))[0]).toEqual({ state: 'UNKNOWN', error_code: 'AGENT_REVOKED' });
      expect((await sql('SELECT status FROM orders WHERE id = $1', [orderId]))[0]).toEqual({ status: 'NEEDS_ATTENTION' });
      // The money stays held until a person decides; the history names who revoked.
      expect((await sql('SELECT status FROM payments WHERE order_id = $1', [orderId]))[0]).toEqual({ status: 'AUTHORIZED' });
      expect(
        (await sql('SELECT from_status, to_status, actor FROM order_events WHERE order_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1', [orderId]))[0],
      ).toEqual({ from_status: 'QUEUED', to_status: 'NEEDS_ATTENTION', actor: `user:${OWNER}` });
      expect((await owner.get('/attention').expect(200)).body.awaitingDecision.orderIds).toContain(orderId);
    });

    it('a revoked connector stays revoked: calling again is harmless, it cannot be paired or given printers', async () => {
      const again = await owner.post(`/agents/${AGENT}/revoke`).expect(200);
      expect(again.body).toMatchObject({ agentId: AGENT, detachedPrinters: 0, unfinishedJobs: 0 });
      expect((await owner.post(`/agents/${AGENT}/pairing-code`).expect(409)).body.code).toBe('AGENT_REVOKED');
      expect((await owner.patch(`/printers/${PRINTER}`, { agentId: AGENT }).expect(422)).body.code).toBe('AGENT_REVOKED');
      const listed = ((await owner.get('/agents').expect(200)).body as { id: string; status: string; printers: unknown[] }[]).find((a) => a.id === AGENT)!;
      expect(listed).toMatchObject({ status: 'REVOKED', printers: [] });
      expect(listed).not.toHaveProperty('keyHash');
      // The owner attaches the printer to another connector of the same location.
      expect((await owner.patch(`/printers/${PRINTER}`, { agentId: SIBLING_AGENT }).expect(200)).body.agent).toEqual({ id: SIBLING_AGENT, name: 'Back PC' });
    });

    it('a revocation decided on another API instance closes the socket on the next tick', async () => {
      const back = await connected(SIBLING_AGENT, SIBLING_KEY);
      await sql('UPDATE edge_agents SET revoked_at = now() WHERE id = $1', [SIBLING_AGENT]);
      await gateway.tick();
      expect(await back.closed()).toBe(4401);
    });
  });
});
