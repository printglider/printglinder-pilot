import { createDbClient, type PrismaClient } from '@selfprint/db';
import { startTestDatabase, type TestDatabase } from '@selfprint/db/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DocumentQueue } from './queue.ts';

const PLAN = '01960000-0000-7000-8000-000000000001';
const SHOP = '01960000-0000-7000-8000-00000000000a';
const LOCATION = '01960000-0000-7000-8000-00000000a001';
const PRINTER = '01960000-0000-7000-8000-0000000000a1';


/**
 * Real Postgres (PGlite). The session stays superuser, like the worker's BYPASSRLS role: the worker
 * serves every shop. Covers the SQL that makes the documents table work as a queue (D-083).
 */
describe('DocumentQueue', () => {
  let database: TestDatabase;
  let db: PrismaClient;
  let queue: DocumentQueue;

  beforeAll(async () => {
    database = await startTestDatabase(55_441);
    await database.db.exec(`
      INSERT INTO plans (id, code, name, monthly_fee_cents, fee_bps) VALUES ('${PLAN}', 'starter', 'Starter', 2900, 500);
      INSERT INTO tenants (id, name, status, plan_id, notification_email, updated_at)
        VALUES ('${SHOP}', 'Sunshine Prints', 'ACTIVE', '${PLAN}', 'a@example.com', now());
      INSERT INTO locations (id, tenant_id, name, address, city, state, zip, county)
        VALUES ('${LOCATION}', '${SHOP}', 'Brickell', '1 St', 'Miami', 'FL', '33131', 'Miami-Dade');
      INSERT INTO printers (id, tenant_id, location_id, name, vendor, ipp_uri, status, minimum_order_cents, max_pages, updated_at)
        VALUES ('${PRINTER}', '${SHOP}', '${LOCATION}', 'Front desk', 'KYOCERA', 'ipp://10.0.0.5/ipp/print', 'ONLINE', 100, 42, now());
    `);
    db = createDbClient({ connectionString: database.appUrl, poolSize: 1 });
    queue = new DocumentQueue(db, 300);
    // Loading PGlite (WebAssembly) and applying migrations is slow on 1 CPU (the doc-worker container).
  }, 60_000);

  afterAll(async () => {
    await db?.$disconnect();
    await database?.stop();
  });

  let base = 0;
  beforeEach(async () => {
    // order_events is append-only (D-034 trigger), so nothing is deleted: each test gets fresh order
    // numbers and earlier orders leave the queue.
    base += 10;
    await database.db.exec(`UPDATE orders SET status = 'CANCELLED' WHERE status IN ('PROCESSING', 'DRAFT')`);
  });

  const order = (n: number) => `01960000-0000-7000-8000-0000000d${String(base + n).padStart(4, '0')}`;

  /** An order in `status` with a document; uploadedMinutesAgo = null means "form issued, not uploaded". */
  async function seed(n: number, status: string, uploadedMinutesAgo: number | null, extra = '') {
    await database.db.exec(`
      INSERT INTO orders (id, tenant_id, printer_id, short_code, access_token_hash, status, updated_at)
        VALUES ('${order(n)}', '${SHOP}', '${PRINTER}', 'C${base + n}', md5('${order(n)}') || md5('x${order(n)}'), '${status}', now());
      INSERT INTO documents (id, tenant_id, order_id, original_filename, declared_mime_type, size_bytes, quarantine_key, uploaded_at ${extra ? ', ' + extra.split('=')[0] : ''})
        VALUES (gen_random_uuid(), '${SHOP}', '${order(n)}', 'f.pdf', 'application/pdf', 10, 'q/${n}',
                ${uploadedMinutesAgo === null ? 'NULL' : `now() - interval '${uploadedMinutesAgo} minutes'`}
                ${extra ? ', ' + extra.split('=')[1] : ''});
    `);
  }

  it('takes the oldest uploaded document, with the printer page limit, and counts the attempt', async () => {
    await seed(1, 'PROCESSING', 1);
    await seed(2, 'PROCESSING', 5);
    const job = await queue.claim();
    expect(job).toMatchObject({ orderId: order(2), tenantId: SHOP, quarantineKey: 'q/2', attempts: 1, maxPages: 42 });
  });

  it('ignores documents not uploaded yet and orders not PROCESSING', async () => {
    await seed(1, 'DRAFT', null);
    await seed(2, 'CANCELLED', 1);
    expect(await queue.claim()).toBeNull();
  });

  it('a claimed document is not handed out again while its lease is valid', async () => {
    await seed(1, 'PROCESSING', 1);
    expect(await queue.claim()).not.toBeNull();
    expect(await queue.claim()).toBeNull();
  });

  it('an abandoned claim (expired lease) is retried, with the attempt counted', async () => {
    await seed(1, 'PROCESSING', 30, `claimed_at=now() - interval '10 minutes'`);
    await database.db.exec(`UPDATE documents SET attempts = 1`);
    expect(await queue.claim()).toMatchObject({ orderId: order(1), attempts: 2 });
  });

  it('release frees the lease immediately for a retry', async () => {
    await seed(1, 'PROCESSING', 1);
    const job = (await queue.claim())!;
    await queue.release(job);
    expect(await queue.claim()).toMatchObject({ attempts: 2 });
  });

  it('markClean: document CLEAN, order READY, history entry, all together', async () => {
    await seed(1, 'PROCESSING', 1);
    const job = (await queue.claim())!;
    const ok = await queue.markClean(job, { detectedType: 'application/pdf', cleanKey: 'c/1', cleanSizeBytes: 1234, sha256: 'b'.repeat(64), pageCount: 7, previewCount: 3 });
    expect(ok).toBe(true);
    const doc = await db.document.findFirstOrThrow({ where: { orderId: order(1) } });
    expect(doc).toMatchObject({ scanStatus: 'CLEAN', pageCount: 7, previewCount: 3, cleanKey: 'c/1', cleanSizeBytes: 1234, claimedAt: null });
    expect(doc.processedAt).not.toBeNull();
    expect(await db.order.findUniqueOrThrow({ where: { id: order(1) } })).toMatchObject({ status: 'READY', version: 1 }); // seeded at 0
    expect(await db.orderEvent.findMany({ where: { orderId: order(1) } })).toEqual([
      expect.objectContaining({ fromStatus: 'PROCESSING', toStatus: 'READY', actor: 'doc-worker' }),
    ]);
    expect(await queue.claim()).toBeNull();
  });

  it('markRejected: document REJECTED with reason, order REJECTED', async () => {
    await seed(1, 'PROCESSING', 1);
    const job = (await queue.claim())!;
    expect(await queue.markRejected(job, 'ENCRYPTED', null)).toBe(true);
    expect(await db.document.findFirstOrThrow({ where: { orderId: order(1) } })).toMatchObject({
      scanStatus: 'REJECTED',
      rejectReason: 'ENCRYPTED',
    });
    expect(await db.order.findUniqueOrThrow({ where: { id: order(1) } })).toMatchObject({ status: 'REJECTED' });
  });

  it('does not touch an order that left PROCESSING meanwhile', async () => {
    await seed(1, 'PROCESSING', 1);
    const job = (await queue.claim())!;
    await database.db.exec(`UPDATE orders SET status = 'CANCELLED'`);
    expect(await queue.markClean(job, { detectedType: 'application/pdf', cleanKey: 'c', cleanSizeBytes: 1, sha256: 'b'.repeat(64), pageCount: 1, previewCount: 0 })).toBe(
      false,
    );
    expect(await db.document.findFirstOrThrow({ where: { orderId: order(1) } })).toMatchObject({ scanStatus: 'PENDING' });
  });
});
