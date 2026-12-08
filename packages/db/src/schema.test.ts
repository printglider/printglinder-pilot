import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { ORDER_STATUSES, PAYMENT_STATUSES, PAPER_SIZES, COLOR_MODES } from '@selfprint/domain';
import { beforeAll, describe, expect, it } from 'vitest';

const prismaDir = join(import.meta.dirname, '..', 'prisma');
const schema = readFileSync(join(prismaDir, 'schema.prisma'), 'utf8');

function prismaEnum(name: string): string[] {
  const body = schema.match(new RegExp(`enum ${name} \\{([^}]*)\\}`))?.[1] ?? '';
  return body
    .split('\n')
    .map((line) => line.replace(/\/\/.*/, '').trim())
    .filter(Boolean);
}

describe('prisma enums mirror the domain', () => {
  it.each([
    ['OrderStatus', ORDER_STATUSES],
    ['PaymentStatus', PAYMENT_STATUSES],
    ['PaperSize', PAPER_SIZES],
    ['ColorMode', COLOR_MODES],
  ])('%s', (name, values) => {
    expect(prismaEnum(name)).toEqual([...values]);
  });
});

describe('row level security (real Postgres via PGlite)', () => {
  const db = new PGlite();
  const tenantA = '01900000-0000-7000-8000-00000000000a';
  const tenantB = '01900000-0000-7000-8000-00000000000b';

  beforeAll(async () => {
    const migrationsDir = join(prismaDir, 'migrations');
    for (const dir of readdirSync(migrationsDir).filter((d) => /^\d+_/.test(d)).sort()) {
      await db.exec(readFileSync(join(migrationsDir, dir, 'migration.sql'), 'utf8'));
    }
    // Seed as superuser (bypasses RLS), like infrastructure/seed scripts would.
    await db.exec(`
      INSERT INTO plans (id, code, name, monthly_fee_cents, fee_bps) VALUES ('01900000-0000-7000-8000-000000000001', 'starter', 'Starter', 2900, 500);
      INSERT INTO tenants (id, name, plan_id, notification_email, updated_at) VALUES
        ('${tenantA}', 'Shop A', '01900000-0000-7000-8000-000000000001', 'a@example.com', now()),
        ('${tenantB}', 'Shop B', '01900000-0000-7000-8000-000000000001', 'b@example.com', now());
      INSERT INTO locations (id, tenant_id, name, address, city, state, zip, county) VALUES
        ('01900000-0000-7000-8000-0000000000a1', '${tenantA}', 'A Main', '1 St', 'Miami', 'FL', '33101', 'Miami-Dade'),
        ('01900000-0000-7000-8000-0000000000b1', '${tenantB}', 'B Main', '2 St', 'Tampa', 'FL', '33601', 'Hillsborough');
      CREATE ROLE app_user NOLOGIN;
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
    `);
  });

  async function asTenant<T>(tenantId: string | null, fn: () => Promise<T>): Promise<T> {
    await db.exec('BEGIN; SET LOCAL ROLE app_user;');
    if (tenantId) await db.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
    try {
      return await fn();
    } finally {
      await db.exec('ROLLBACK;');
    }
  }

  it('a tenant only sees its own rows', async () => {
    const rows = await asTenant(tenantA, () => db.query<{ name: string }>('SELECT name FROM locations'));
    expect(rows.rows.map((r) => r.name)).toEqual(['A Main']);
  });

  it('without tenant context nothing is visible (fail closed)', async () => {
    const rows = await asTenant(null, () => db.query('SELECT * FROM locations'));
    expect(rows.rows).toHaveLength(0);
  });

  it('cannot write rows for another tenant', async () => {
    await expect(
      asTenant(tenantA, () =>
        db.query(
          `INSERT INTO locations (id, tenant_id, name, address, city, state, zip, county)
           VALUES ('01900000-0000-7000-8000-0000000000a2', $1, 'X', 'x', 'x', 'FL', '1', 'x')`,
          [tenantB],
        ),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('order history cannot be rewritten', async () => {
    await expect(db.exec(`UPDATE order_events SET actor = 'x'`)).rejects.toThrow(/append-only/);
  });

  it('a device is linked to one printer per shop; unlinked printers are many (D-131)', async () => {
    const printer = (id: string, tenant: string, location: string, ippUri: string | null, deviceUuid: string | null) =>
      db.query(
        `INSERT INTO printers (id, tenant_id, location_id, name, vendor, ipp_uri, device_uuid, updated_at)
         VALUES ($1, $2, $3, 'P', 'OTHER', $4, $5, now())`,
        [id, tenant, location, ippUri, deviceUuid],
      );
    const device = '4509A320-00A0-008F-00B6-002507510ECA';
    await printer('01900000-0000-7000-8000-0000000000c1', tenantA, '01900000-0000-7000-8000-0000000000a1', null, null);
    await printer('01900000-0000-7000-8000-0000000000c2', tenantA, '01900000-0000-7000-8000-0000000000a1', null, null);
    await printer('01900000-0000-7000-8000-0000000000c3', tenantA, '01900000-0000-7000-8000-0000000000a1', 'ipp://10.0.0.5/ipp/print', device);
    // The same device in another shop is not this shop's business.
    await printer('01900000-0000-7000-8000-0000000000c4', tenantB, '01900000-0000-7000-8000-0000000000b1', 'ipp://10.0.0.5/ipp/print', device);
    await expect(
      printer('01900000-0000-7000-8000-0000000000c5', tenantA, '01900000-0000-7000-8000-0000000000a1', 'ipp://10.0.0.9/ipp/print', device.toLowerCase()),
    ).rejects.toThrow(/printers_tenant_id_device_uuid_key/);
    const stored = await db.query<{ device_uuid: string }>(`SELECT device_uuid FROM printers WHERE id = '01900000-0000-7000-8000-0000000000c3'`);
    expect(stored.rows[0]?.device_uuid).toBe(device.toLowerCase());
  });
});
