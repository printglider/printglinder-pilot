import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import { createKeyring, signQrToken } from '@selfprint/qr-token';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/bootstrap.js';
import { ENV, loadEnv } from '../../src/config/env.js';
import { CLOCK, type Clock } from '../../src/infrastructure/clock/clock.module.js';
import { SYSTEM_ROLE, type TestDatabase } from '@selfprint/db/testing';
import type { PrismaClient, TenantTx } from '@selfprint/db';
import { DB, SYSTEM_DB, SystemDb } from '../../src/infrastructure/database/database.module.js';
import { ObjectStorage, storageConfigFromEnv } from '@selfprint/storage';
import { OBJECT_STORAGE } from '../../src/infrastructure/storage/storage.module.js';
import { installContractCheck } from './contract-check.js';

/**
 * S3 in memory: signing is the real code (it is offline anyway); HEAD/GET/PUT hit a Map.
 * Tests "upload" with `storage.put(bucket, key, bytes)`, as the browser would.
 */
export class FakeObjectStorage extends ObjectStorage {
  readonly objects = new Map<string, Uint8Array>();

  put(bucket: string, key: string, body: Uint8Array): void {
    this.objects.set(`${bucket}/${key}`, body);
  }
  override async sizeOf(bucket: string, key: string): Promise<number | null> {
    return this.objects.get(`${bucket}/${key}`)?.byteLength ?? null;
  }
  override async download(bucket: string, key: string): Promise<Uint8Array> {
    const body = this.objects.get(`${bucket}/${key}`);
    if (!body) throw new Error(`no object ${key}`);
    return body;
  }
  override async upload(bucket: string, key: string, body: Uint8Array): Promise<void> {
    this.put(bucket, key, body);
  }
}

/**
 * PGlite has one session, shared by every connection, and it runs as the restricted app role. The system
 * connection is simulated by switching to a BYPASSRLS role for the length of each transaction.
 */
class TestSystemDb extends SystemDb {
  private readonly client: PrismaClient;
  constructor(client: PrismaClient) {
    super(client);
    this.client = client;
  }
  override run<T>(fn: (tx: TenantTx) => Promise<T>): Promise<T> {
    return this.client.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE ${SYSTEM_ROLE}`);
      return fn(tx);
    });
  }
}

export const TEST_BUCKETS = { quarantine: 'test-quarantine', clean: 'test-clean' } as const;
export const TEST_WEBHOOK_SECRET = 'test-fake-payments-webhook-secret';

export interface TestApp {
  readonly app: INestApplication;
  readonly storage: FakeObjectStorage;
  /** Signs a QR token with the same key the app uses. */
  qr(printerId: string, tenantId: string, qrVersion?: number): string;
}

/**
 * Builds the real AppModule with test env (and optionally a fixed clock), wired to the test database.
 * Every response is checked against @selfprint/api-contract (D-124). `override` replaces more providers.
 */
export async function createTestApp(
  database: TestDatabase,
  options: { env?: Record<string, string>; clock?: Clock; override?: (builder: TestingModuleBuilder) => TestingModuleBuilder } = {},
): Promise<TestApp> {
  const key = randomBytes(32).toString('base64');
  const keyring = createKeyring(1, { 1: key });

  let builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(ENV)
    .useValue(
      loadEnv({
        NODE_ENV: 'test',
        DATABASE_URL: database.appUrl,
        SYSTEM_DATABASE_URL: database.appUrl, // unused: SystemDb is replaced below
        DB_POOL_SIZE: '1', // PGlite serves one connection at a time
        QR_KEYRING: JSON.stringify({ currentKid: 1, keys: { 1: key } }),
        FAKE_PAYMENTS_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
        // The settlement relay never fires on its own during a run: tests call SettlementRelay.tick().
        PAYMENT_RELAY_INTERVAL_SECONDS: '3600',
        // Same for the sweeps (D-105): tests call the use cases or SweepScheduler.*.tick().
        SWEEP_INTERVAL_SECONDS: '3600',
        HOUSEKEEPING_INTERVAL_SECONDS: '86400',
        ...options.env,
      }),
    );
  const storage = new FakeObjectStorage(
    storageConfigFromEnv({
      S3_ENDPOINT: 'http://s3.internal.test:9000',
      S3_PUBLIC_ENDPOINT: 'http://localhost:9000',
      S3_ACCESS_KEY_ID: 'test',
      S3_SECRET_ACCESS_KEY: 'test-secret',
      S3_BUCKET_QUARANTINE: TEST_BUCKETS.quarantine,
      S3_BUCKET_CLEAN: TEST_BUCKETS.clean,
    }),
  );
  builder = builder.overrideProvider(OBJECT_STORAGE).useValue(storage);
  // One PGlite connection only: the system client is the app client, and SystemDb switches role per transaction.
  builder = builder.overrideProvider(SYSTEM_DB).useFactory({ factory: (db: PrismaClient) => db, inject: [DB] });
  builder = builder.overrideProvider(SystemDb).useFactory({ factory: (db: PrismaClient) => new TestSystemDb(db), inject: [DB] });
  if (options.clock) builder = builder.overrideProvider(CLOCK).useValue(options.clock);
  if (options.override) builder = options.override(builder);

  const app = configureApp((await builder.compile()).createNestApplication({ rawBody: true }));
  installContractCheck(app);
  await app.init();
  return {
    app,
    storage,
    qr: (printerId, tenantId, qrVersion = 1) => signQrToken({ printerId, tenantId, qrVersion }, keyring),
  };
}
