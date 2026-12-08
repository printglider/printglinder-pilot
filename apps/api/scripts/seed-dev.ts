/**
 * Local development data: one shop in Miami with one online printer, its prices and its edge connector.
 * Idempotent (upserts with fixed ids). Prints the QR URL to try the checkout, and a pairing code for the
 * connector while it is not paired yet (REPAIR_AGENT=1 forgets its key and issues a new code).
 * Run: pnpm --filter @selfprint/api seed:dev
 */
import { createHash, randomInt } from 'node:crypto';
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
  agent: '01930000-0000-7000-8000-0000000000ad',
  owner: '01930000-0000-7000-8000-0000000000ae',
};
/** auth_provider_id of the dev shop owner: the admin logs in with `Bearer fake-admin:dev_owner` (D-111). */
const DEV_OWNER = 'dev_owner';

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
  // Saves a trip to the admin (POST /admin/tenants/:id/agents, D-118): an agent for the location, with a one-time pairing code.
  // The printer stays ONLINE until a connector connects for the first time; from then on, heartbeats decide (D-092).
  const existingAgent = await db.edgeAgent.findUnique({ where: { id: ids.agent }, select: { keyHash: true } });
  let pairingCode: string | null = null;
  if (!existingAgent?.keyHash || process.env['REPAIR_AGENT'] === '1') {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // same as the API (agent-secrets.ts)
    pairingCode = Array.from({ length: 8 }, () => alphabet[randomInt(alphabet.length)]).join('');
    const pairing = {
      keyHash: null,
      pairingCodeHash: createHash('sha256').update(pairingCode).digest('hex'),
      pairingExpiresAt: new Date(Date.now() + 15 * 60_000),
    };
    await db.edgeAgent.upsert({
      where: { id: ids.agent },
      update: pairing,
      create: { id: ids.agent, tenantId: ids.tenant, locationId: ids.location, name: 'Front desk PC (dev)', ...pairing },
    });
  }

  const printer = await db.printer.upsert({
    where: { id: ids.printer },
    update: { agentId: ids.agent },
    create: {
      id: ids.printer,
      tenantId: ids.tenant,
      locationId: ids.location,
      name: 'Front desk',
      vendor: 'KYOCERA',
      ippUri: 'ipp://192.168.1.50:631/ipp/print',
      agentId: ids.agent,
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

  // A shop owner for the admin, with the fake login (D-111).
  await db.user.upsert({
    where: { id: ids.owner },
    update: {},
    create: { id: ids.owner, authProviderId: DEV_OWNER, email: 'owner@selfprint.dev' },
  });
  await db.membership.upsert({
    where: { tenantId_userId: { tenantId: ids.tenant, userId: ids.owner } },
    update: {},
    create: { tenantId: ids.tenant, userId: ids.owner, role: 'OWNER' },
  });

  const ring = JSON.parse(keyringJson) as { currentKid: number; keys: Record<string, string> };
  const keyring = createKeyring(ring.currentKid, Object.fromEntries(Object.entries(ring.keys).map(([k, v]) => [Number(k), v])));
  const token = signQrToken({ printerId: printer.id, tenantId: ids.tenant, qrVersion: printer.qrVersion }, keyring);
  const base = process.env['CHECKOUT_BASE_URL'] ?? 'http://localhost:3001'; // same default as the API (D-119)
  console.log(`Seeded. QR for "${printer.name}":\n${base}/q/${token}`);
  console.log(
    pairingCode
      ? `Connector pairing code (valid 15 min): ${pairingCode}  ->  POST http://localhost:3000/agent/v1/pair`
      : 'Connector already paired. New code: docker compose run --rm -e REPAIR_AGENT=1 setup',
  );
  console.log(`Admin (shop owner): Authorization: Bearer fake-admin:${DEV_OWNER}  ->  GET http://localhost:3000/admin/me`);
} finally {
  await db.$disconnect();
}
