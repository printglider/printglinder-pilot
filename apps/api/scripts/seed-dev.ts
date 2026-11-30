/**
 * Local development data: one shop in Miami with one online printer and prices.
 * Idempotent (upserts with fixed ids). Prints the QR URL to try the checkout endpoint.
 * Run: pnpm --filter @selfprint/api seed:dev
 */
import { createDbClient } from '@selfprint/db';
import { createKeyring, signQrToken } from '@selfprint/qr-token';

const systemUrl = process.env['SYSTEM_DATABASE_URL'];
const keyringJson = process.env['QR_KEYRING'];
if (!systemUrl || !keyringJson) throw new Error('Set SYSTEM_DATABASE_URL and QR_KEYRING (see .env.example)');
if (process.env['NODE_ENV'] === 'production') throw new Error('seed-dev must never run in production');

const ids = {
  plan: '01930000-0000-7000-8000-000000000001',
  tenant: '01930000-0000-7000-8000-0000000000aa',
  location: '01930000-0000-7000-8000-0000000000ab',
  printer: '01930000-0000-7000-8000-0000000000ac',
};

// System role (BYPASSRLS): seeding writes across tenants, which the app role cannot do.
const db = createDbClient({ connectionString: systemUrl, poolSize: 1 });

try {
  await db.plan.upsert({
    where: { id: ids.plan },
    update: {},
    create: { id: ids.plan, code: 'starter', name: 'Starter', monthlyFeeCents: 2900, feeBps: 500 },
  });
  await db.tenant.upsert({
    where: { id: ids.tenant },
    update: {},
    create: {
      id: ids.tenant,
      name: 'Sunshine Prints (dev)',
      status: 'ACTIVE',
      planId: ids.plan,
      notificationEmail: 'shop@example.com',
    },
  });
  await db.location.upsert({
    where: { id: ids.location },
    update: {},
    create: {
      id: ids.location,
      tenantId: ids.tenant,
      name: 'Brickell',
      address: '100 Example Ave',
      city: 'Miami',
      state: 'FL',
      zip: '33131',
      county: 'Miami-Dade',
    },
  });
  const printer = await db.printer.upsert({
    where: { id: ids.printer },
    update: {},
    create: {
      id: ids.printer,
      tenantId: ids.tenant,
      locationId: ids.location,
      name: 'Front desk',
      vendor: 'KYOCERA',
      ippUri: 'ipp://192.168.1.50:631/ipp/print',
      status: 'ONLINE',
      minimumOrderCents: 100,
    },
  });
  for (const [paperSize, colorMode, perImpressionCents] of [
    ['LETTER', 'BW', 15],
    ['LETTER', 'COLOR', 75],
    ['LEGAL', 'BW', 20],
  ] as const) {
    await db.printerPrice.upsert({
      where: { printerId_paperSize_colorMode: { printerId: ids.printer, paperSize, colorMode } },
      update: { perImpressionCents },
      create: { tenantId: ids.tenant, printerId: ids.printer, paperSize, colorMode, perImpressionCents },
    });
  }

  const ring = JSON.parse(keyringJson) as { currentKid: number; keys: Record<string, string> };
  const keyring = createKeyring(ring.currentKid, Object.fromEntries(Object.entries(ring.keys).map(([k, v]) => [Number(k), v])));
  const token = signQrToken({ printerId: printer.id, tenantId: ids.tenant, qrVersion: printer.qrVersion }, keyring);
  const base = process.env['CHECKOUT_BASE_URL'] ?? 'http://localhost:3000';
  console.log(`Seeded. QR for "${printer.name}":\n${base}/q/${token}`);
} finally {
  await db.$disconnect();
}
