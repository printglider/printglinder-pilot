import { routes, type RouteDefinition } from '@selfprint/api-contract';
import { startTestDatabase, type TestDatabase } from '@selfprint/db/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PRINTER_CATALOG } from '../src/modules/checkout/application/printer-catalog.port.js';
import { fakeAdminToken } from '../src/modules/admin/infrastructure/fake-admin-identity.js';
import { expressPath, OUTSIDE_THE_CONTRACT } from './support/contract-check.js';
import { createTestApp, type TestApp } from './support/test-app.js';

const PLAN = '01980000-0000-7000-8000-000000000001';
const SHOP = '01980000-0000-7000-8000-00000000000a';
const LOCATION = '01980000-0000-7000-8000-00000000a001';
const PRINTER = '01980000-0000-7000-8000-0000000000a1';
const OWNER = '01980000-0000-7000-8000-0000000d0001';
const AGENT = '01980000-0000-7000-8000-0000000e0001';
const ADMIN_ORIGIN = 'http://localhost:3002';

/** A secret that must never reach a response body, even when something breaks. */
const SECRET = 'postgres://app:hunter2@db.internal/selfprint';

interface ExpressLayer {
  route?: { path: string; methods: Record<string, boolean> };
}

/**
 * The API and @selfprint/api-contract cannot drift apart (D-123, D-124). The other e2e files check every response
 * they get against the contract; this one checks that the route table and the API list the same routes, and the
 * errors no other test reaches.
 */
describe('API contract (D-121 to D-125)', () => {
  let database: TestDatabase;
  let t: TestApp;

  beforeAll(async () => {
    database = await startTestDatabase(55_440);
    await database.seedThenRestrict(`
      INSERT INTO plans (id, code, name, monthly_fee_cents, fee_bps) VALUES ('${PLAN}', 'starter', 'Starter', 2900, 500);
      INSERT INTO tenants (id, name, status, plan_id, notification_email, updated_at) VALUES
        ('${SHOP}', 'Sunshine Prints', 'ACTIVE', '${PLAN}', 'a@example.com', now());
      INSERT INTO locations (id, tenant_id, name, address, city, state, zip, county) VALUES
        ('${LOCATION}', '${SHOP}', 'Brickell', '1 St', 'Miami', 'FL', '33131', 'Miami-Dade');
      INSERT INTO edge_agents (id, tenant_id, location_id, name) VALUES ('${AGENT}', '${SHOP}', '${LOCATION}', 'Front PC');
      INSERT INTO printers (id, tenant_id, location_id, agent_id, name, vendor, ipp_uri, status, minimum_order_cents, updated_at) VALUES
        ('${PRINTER}', '${SHOP}', '${LOCATION}', '${AGENT}', 'Front desk', 'KYOCERA', 'ipp://10.0.0.5/ipp/print', 'ONLINE', 0, now());
      INSERT INTO users (id, auth_provider_id, email) VALUES ('${OWNER}', 'owner_1', 'owner@example.com');
      INSERT INTO memberships (id, tenant_id, user_id, role) VALUES (gen_random_uuid(), '${SHOP}', '${OWNER}', 'OWNER');
    `);
    t = await createTestApp(database, {
      env: { CORS_ORIGINS: ADMIN_ORIGIN },
      // The printer page breaks with an unexpected error, as if the database were down.
      override: (builder) =>
        builder.overrideProvider(PRINTER_CATALOG).useValue({
          findForCheckout: () => Promise.reject(new Error(`connection refused: ${SECRET}`)),
        }),
    });
  });

  afterAll(async () => {
    await t?.app.close();
    await database?.stop();
  });

  const http = () => request(t.app.getHttpServer());
  const owner = { Authorization: `Bearer ${fakeAdminToken('owner_1')}` };

  it('lists the same routes as the API: one without the other fails here', () => {
    const stack = (t.app.getHttpAdapter().getInstance() as { router: { stack: ExpressLayer[] } }).router.stack;
    const registered = stack.flatMap((layer) =>
      layer.route ? Object.keys(layer.route.methods).map((method) => `${method.toUpperCase()} ${layer.route?.path}`) : [],
    );
    const inContract = (Object.values(routes) as RouteDefinition[]).map((r) => `${r.method} ${expressPath(r.path)}`);

    expect(registered.filter((key) => !OUTSIDE_THE_CONTRACT.has(key)).sort()).toEqual([...inContract].sort());
    expect([...OUTSIDE_THE_CONTRACT].filter((key) => !registered.includes(key))).toEqual([]);
  });

  it('answers an unknown route with 404 NOT_FOUND', async () => {
    expect((await http().get('/no/such/route').expect(404)).body).toEqual({ code: 'NOT_FOUND', message: 'Cannot GET /no/such/route' });
  });

  it('answers a malformed id in the path with 400 VALIDATION_FAILED', async () => {
    const res = await http().get(`/admin/tenants/${SHOP}/printers/not-a-uuid`).set(owner).expect(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
  });

  it('answers malformed JSON with 400 VALIDATION_FAILED', async () => {
    const res = await http()
      .patch(`/admin/tenants/${SHOP}`)
      .set(owner)
      .set('Content-Type', 'application/json')
      .send('{"name": ')
      .expect(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
  });

  it('answers an unexpected error with 500 INTERNAL_ERROR, and nothing about it', async () => {
    const res = await http().get(`/q/${t.qr(PRINTER, SHOP)}`).expect(500);
    expect(res.body).toEqual({ code: 'INTERNAL_ERROR' });
    expect(res.text).not.toContain('hunter2');
  });

  it('lets the admin origin use every method of the contract, PATCH included (CORS, D-076)', async () => {
    const res = await http()
      .options(`/admin/tenants/${SHOP}`)
      .set('Origin', ADMIN_ORIGIN)
      .set('Access-Control-Request-Method', 'PATCH')
      .set('Access-Control-Request-Headers', 'authorization,content-type');
    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe(ADMIN_ORIGIN);
    expect(res.headers['access-control-allow-methods']?.split(',')).toEqual(expect.arrayContaining(['GET', 'POST', 'PUT', 'PATCH']));
  });
});
