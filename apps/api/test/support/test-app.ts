import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createKeyring, signQrToken } from '@selfprint/qr-token';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/bootstrap.js';
import { ENV, loadEnv } from '../../src/config/env.js';
import { CLOCK, type Clock } from '../../src/infrastructure/clock/clock.module.js';
import type { TestDatabase } from './test-database.js';

export interface TestApp {
  readonly app: INestApplication;
  /** Signs a QR token with the same key the app uses. */
  qr(printerId: string, tenantId: string, qrVersion?: number): string;
}

/** Builds the real AppModule with test env (and optionally a fixed clock), wired to the test database. */
export async function createTestApp(
  database: TestDatabase,
  options: { env?: Record<string, string>; clock?: Clock } = {},
): Promise<TestApp> {
  const key = randomBytes(32).toString('base64');
  const keyring = createKeyring(1, { 1: key });

  let builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(ENV)
    .useValue(
      loadEnv({
        NODE_ENV: 'test',
        DATABASE_URL: database.appUrl,
        DB_POOL_SIZE: '1', // PGlite serves one connection at a time
        QR_KEYRING: JSON.stringify({ currentKid: 1, keys: { 1: key } }),
        ...options.env,
      }),
    );
  if (options.clock) builder = builder.overrideProvider(CLOCK).useValue(options.clock);

  const app = configureApp((await builder.compile()).createNestApplication());
  await app.init();
  return {
    app,
    qr: (printerId, tenantId, qrVersion = 1) => signQrToken({ printerId, tenantId, qrVersion }, keyring),
  };
}
