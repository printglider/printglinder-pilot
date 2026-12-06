import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createKeyring, signQrToken } from '@selfprint/qr-token';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/bootstrap.js';
import { ENV, loadEnv } from '../../src/config/env.js';
import { CLOCK, type Clock } from '../../src/infrastructure/clock/clock.module.js';
import type { TestDatabase } from '@selfprint/db/testing';
import { ObjectStorage, storageConfigFromEnv } from '@selfprint/storage';
import { OBJECT_STORAGE } from '../../src/infrastructure/storage/storage.module.js';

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

export const TEST_BUCKETS = { quarantine: 'test-quarantine', clean: 'test-clean' } as const;

export interface TestApp {
  readonly app: INestApplication;
  readonly storage: FakeObjectStorage;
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
  if (options.clock) builder = builder.overrideProvider(CLOCK).useValue(options.clock);

  const app = configureApp((await builder.compile()).createNestApplication());
  await app.init();
  return {
    app,
    storage,
    qr: (printerId, tenantId, qrVersion = 1) => signQrToken({ printerId, tenantId, qrVersion }, keyring),
  };
}
