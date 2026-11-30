import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createKeyring, signQrToken } from '@selfprint/qr-token';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/bootstrap.js';
import { ENV, loadEnv } from '../src/config/env.js';
import { startTestDatabase, type TestDatabase } from './support/test-database.js';

const PLAN = '01930000-0000-7000-8000-000000000001';
const SHOP_A = '01930000-0000-7000-8000-00000000000a';
const SHOP_B = '01930000-0000-7000-8000-00000000000b';
const PRINTER_A = '01930000-0000-7000-8000-0000000000a1';
const PRINTER_B = '01930000-0000-7000-8000-0000000000b1';
const PRINTER_A_OFF = '01930000-0000-7000-8000-0000000000a2';

const key = randomBytes(32).toString('base64');
const keyring = createKeyring(1, { 1: key });
const qr = (printerId: string, tenantId: string, qrVersion = 1) => signQrToken({ printerId, tenantId, qrVersion }, keyring);

describe('GET /q/:token (checkout entry point)', () => {
  let database: TestDatabase;
  let app: INestApplication;

  beforeAll(async () => {
    database = await startTestDatabase(55_432);
    // Seed as superuser (bypasses RLS), like a provisioning script; then the API runs as app_user.
    await database.seedThenRestrict(`
      INSERT INTO plans (id, code, name, monthly_fee_cents, fee_bps) VALUES ('${PLAN}', 'starter', 'Starter', 2900, 500);
      INSERT INTO tenants (id, name, status, plan_id, notification_email, updated_at) VALUES
        ('${SHOP_A}', 'Sunshine Prints', 'ACTIVE', '${PLAN}', 'a@example.com', now()),
        ('${SHOP_B}', 'Gulf Copies', 'ACTIVE', '${PLAN}', 'b@example.com', now());
      INSERT INTO locations (id, tenant_id, name, address, city, state, zip, county) VALUES
        ('01930000-0000-7000-8000-00000000a001', '${SHOP_A}', 'Brickell', '1 St', 'Miami', 'FL', '33131', 'Miami-Dade'),
        ('01930000-0000-7000-8000-00000000b001', '${SHOP_B}', 'Downtown', '2 St', 'Tampa', 'FL', '33602', 'Hillsborough');
      INSERT INTO printers (id, tenant_id, location_id, name, vendor, ipp_uri, status, qr_version, minimum_order_cents, enabled, updated_at) VALUES
        ('${PRINTER_A}', '${SHOP_A}', '01930000-0000-7000-8000-00000000a001', 'Front desk', 'KYOCERA', 'ipp://10.0.0.5/ipp/print', 'ONLINE', 2, 100, true, now()),
        ('${PRINTER_A_OFF}', '${SHOP_A}', '01930000-0000-7000-8000-00000000a001', 'Back room', 'KONICA_MINOLTA', 'ipp://10.0.0.6/ipp/print', 'OFFLINE', 1, 0, false, now()),
        ('${PRINTER_B}', '${SHOP_B}', '01930000-0000-7000-8000-00000000b001', 'Kiosk', 'KYOCERA', 'ipp://10.1.0.5/ipp/print', 'ONLINE', 1, 0, true, now());
      INSERT INTO printer_prices (id, tenant_id, printer_id, paper_size, color_mode, per_impression_cents) VALUES
        ('01930000-0000-7000-8000-0000000c0001', '${SHOP_A}', '${PRINTER_A}', 'LETTER', 'BW', 15),
        ('01930000-0000-7000-8000-0000000c0002', '${SHOP_A}', '${PRINTER_A}', 'LETTER', 'COLOR', 75);
    `);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ENV)
      .useValue(
        loadEnv({
          NODE_ENV: 'test',
          DATABASE_URL: database.appUrl,
          DB_POOL_SIZE: '1', // PGlite serves one connection at a time
          QR_KEYRING: JSON.stringify({ currentKid: 1, keys: { 1: key } }),
        }),
      )
      .compile();
    app = configureApp(moduleRef.createNestApplication());
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    await database?.stop();
  });

  it('returns the printer, shop and prices for a valid QR', async () => {
    const res = await request(app.getHttpServer()).get(`/q/${qr(PRINTER_A, SHOP_A, 2)}`).expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual({
      printer: { id: PRINTER_A, name: 'Front desk', status: 'ONLINE', acceptingOrders: true },
      shop: { name: 'Sunshine Prints', location: 'Brickell', city: 'Miami' },
      pricing: {
        minimumOrderCents: 100,
        perImpressionCents: [
          { paperSize: 'LETTER', colorMode: 'BW', cents: 15 },
          { paperSize: 'LETTER', colorMode: 'COLOR', cents: 75 },
        ],
      },
      limits: { maxPages: 200, maxCopies: 50 },
    });
  });

  it('rejects a tampered token', async () => {
    const token = qr(PRINTER_A, SHOP_A, 2);
    const tampered = token.slice(0, -2) + (token.endsWith('AA') ? 'BB' : 'AA');
    const res = await request(app.getHttpServer()).get(`/q/${tampered}`).expect(404);
    expect(res.body.code).toBe('QR_INVALID');
  });

  it('rejects an old sticker after the QR version was bumped', async () => {
    const res = await request(app.getHttpServer()).get(`/q/${qr(PRINTER_A, SHOP_A, 1)}`).expect(404);
    expect(res.body.code).toBe('QR_REVOKED');
  });

  it('hides disabled printers', async () => {
    const res = await request(app.getHttpServer()).get(`/q/${qr(PRINTER_A_OFF, SHOP_A)}`).expect(404);
    expect(res.body.code).toBe('PRINTER_UNAVAILABLE');
  });

  it('RLS: a token scoped to shop A cannot read shop B printer', async () => {
    // Signed with our own key, so only the database (RLS) stands between shop A and shop B here.
    const res = await request(app.getHttpServer()).get(`/q/${qr(PRINTER_B, SHOP_A)}`).expect(404);
    expect(res.body.code).toBe('QR_INVALID');
  });

  it('health check answers without touching the database', async () => {
    await request(app.getHttpServer()).get('/health').expect(200, { status: 'ok' });
  });
});
