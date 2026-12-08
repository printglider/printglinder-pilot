import { Injectable } from '@nestjs/common';
import { Prisma, type TenantTx } from '@selfprint/db';
import { TenantDb } from '../../../infrastructure/database/database.module.js';
import { FINAL_JOB_STATES } from '../../agents/application/job-state.js';
import { discoveryStatus, type DiscoveryResult } from '../../agents/application/printer-discovery.js';
import { agentsToResync, nextDeviceUuid, placementProblem, statusAfterLinkChange, type LinkCandidate } from '../application/setup-rules.js';
import type {
  LocationFields,
  PriceListInput,
  PrinterFields,
  PrinterWriteResult,
  RequestDiscoveryResult,
  RevokeAgentResult,
  ShopAgent,
  ShopLocation,
  ShopPatch,
  ShopPrinter,
  ShopProfile,
  ShopSetupRepository,
  StoredDiscovery,
} from '../application/shop-setup.repository.port.js';

const SHOP_SELECT = { id: true, name: true, status: true, notificationEmail: true, plan: { select: { code: true, name: true } } } as const;
const LOCATION_SELECT = { id: true, name: true, address: true, city: true, state: true, zip: true, county: true, timezone: true, createdAt: true } as const;
const PRINTER_SELECT = {
  id: true,
  name: true,
  vendor: true,
  model: true,
  ippUri: true,
  deviceUuid: true,
  enabled: true,
  status: true,
  statusReasons: true,
  statusChangedAt: true,
  location: { select: { id: true, name: true } },
  agent: { select: { id: true, name: true } },
  qrVersion: true,
  minimumOrderCents: true,
  maxPages: true,
  maxCopies: true,
  prices: { select: { paperSize: true, colorMode: true, perImpressionCents: true }, orderBy: [{ paperSize: 'asc' }, { colorMode: 'asc' }] },
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.PrinterSelect;
const OPEN_JOB = { state: { notIn: [...FINAL_JOB_STATES] } };
const DISCOVERY_SELECT = {
  discoveryId: true,
  discoveryProbe: true,
  discoveryRequestedAt: true,
  discoverySentAt: true,
  discoveredAt: true,
  discoveryResult: true,
} satisfies Prisma.EdgeAgentSelect;

type DiscoveryRow = Prisma.EdgeAgentGetPayload<{ select: typeof DISCOVERY_SELECT }>;

function storedDiscovery(row: DiscoveryRow): StoredDiscovery | null {
  if (!row.discoveryId || !row.discoveryRequestedAt) return null;
  return {
    discoveryId: row.discoveryId,
    probe: row.discoveryProbe,
    requestedAt: row.discoveryRequestedAt,
    sentAt: row.discoverySentAt,
    discoveredAt: row.discoveredAt,
    // Only the gateway writes it, after validating printers.discovered against the protocol (D-133).
    result: (row.discoveryResult as unknown as DiscoveryResult | null) ?? null,
  };
}

/** Every query runs in the shop's RLS scope: an id of another shop is simply not found (D-112). */
@Injectable()
export class PrismaShopSetupRepository implements ShopSetupRepository {
  constructor(private readonly tenantDb: TenantDb) {}

  // ---------- shop and locations (D-116) ----------

  getShop(tenantId: string): Promise<ShopProfile> {
    return this.tenantDb.run(tenantId, (tx) => tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: SHOP_SELECT }));
  }

  updateShop(tenantId: string, patch: ShopPatch): Promise<ShopProfile> {
    return this.tenantDb.run(tenantId, (tx) => tx.tenant.update({ where: { id: tenantId }, data: patch, select: SHOP_SELECT }));
  }

  listLocations(tenantId: string): Promise<ShopLocation[]> {
    return this.tenantDb.run(tenantId, (tx) => tx.location.findMany({ orderBy: { createdAt: 'asc' }, select: LOCATION_SELECT }));
  }

  createLocation(tenantId: string, fields: LocationFields): Promise<ShopLocation> {
    return this.tenantDb.run(tenantId, (tx) => tx.location.create({ data: { tenantId, ...fields }, select: LOCATION_SELECT }));
  }

  updateLocation(tenantId: string, locationId: string, patch: Partial<LocationFields>): Promise<ShopLocation | null> {
    return this.tenantDb.run(tenantId, async (tx) => {
      const { count } = await tx.location.updateMany({ where: { id: locationId }, data: patch });
      return count === 0 ? null : tx.location.findUniqueOrThrow({ where: { id: locationId }, select: LOCATION_SELECT });
    });
  }

  // ---------- printers (D-117) and prices (D-120) ----------

  listPrinters(tenantId: string): Promise<ShopPrinter[]> {
    return this.tenantDb.run(tenantId, (tx) => tx.printer.findMany({ orderBy: { createdAt: 'asc' }, select: PRINTER_SELECT }));
  }

  findPrinter(tenantId: string, printerId: string): Promise<ShopPrinter | null> {
    return this.tenantDb.run(tenantId, (tx) => tx.printer.findUnique({ where: { id: printerId }, select: PRINTER_SELECT }));
  }

  createPrinter(tenantId: string, fields: PrinterFields): Promise<PrinterWriteResult> {
    return this.deviceUnique(
      this.tenantDb.run(tenantId, async (tx): Promise<PrinterWriteResult> => {
        const problem = await this.placement(tx, fields.locationId, fields.agentId);
        if (problem) return { ok: false, reason: problem };
        const after = { ...fields, deviceUuid: nextDeviceUuid({ ippUri: null, deviceUuid: null }, fields) };
        if (await this.deviceTaken(tx, after.deviceUuid, null)) return { ok: false, reason: 'DEVICE_ALREADY_LINKED' };
        // OFFLINE until its connector's heartbeat says otherwise (D-092); "not-linked" when it has no device yet (D-131).
        const { statusReasons } = statusAfterLinkChange(null, after)!;
        const printer = await tx.printer.create({ data: { tenantId, ...after, statusReasons }, select: { id: true } });
        const resync = agentsToResync(null, after);
        await this.bumpConfig(tx, resync);
        return { ok: true, printerId: printer.id, resync };
      }),
    );
  }

  updatePrinter(tenantId: string, printerId: string, patch: Partial<PrinterFields>, now: Date): Promise<PrinterWriteResult> {
    return this.deviceUnique(
      this.tenantDb.run(tenantId, async (tx): Promise<PrinterWriteResult> => {
        // Locked: two admins editing the same printer must not both decide which connectors to resync.
        const [locked] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM printers WHERE id = ${printerId}::uuid FOR UPDATE`;
        if (!locked) return { ok: false, reason: 'PRINTER_NOT_FOUND' };
        const before = await tx.printer.findUniqueOrThrow({
          where: { id: printerId },
          select: { locationId: true, agentId: true, name: true, vendor: true, ippUri: true, deviceUuid: true, enabled: true },
        });
        // The device goes with its address (D-134): a new address without a device clears it.
        const after = { ...before, ...patch, deviceUuid: nextDeviceUuid(before, patch) };

        if (patch.locationId !== undefined || patch.agentId !== undefined) {
          const problem = await this.placement(tx, after.locationId, after.agentId);
          if (problem) return { ok: false, reason: problem };
        }
        const leavesItsConnector = after.agentId !== before.agentId || (before.ippUri !== null && after.ippUri === null);
        if (before.agentId && leavesItsConnector) {
          // Its open jobs belong to its connector, which would no longer know the printer (moved to another one, or
          // unlinked from its device, D-134): let them finish first.
          const open = await tx.printJob.count({ where: { printerId, agentId: before.agentId, ...OPEN_JOB } });
          if (open > 0) return { ok: false, reason: 'PRINTER_HAS_OPEN_JOBS' };
        }
        if (after.deviceUuid !== before.deviceUuid && (await this.deviceTaken(tx, after.deviceUuid, printerId))) {
          return { ok: false, reason: 'DEVICE_ALREADY_LINKED' };
        }

        // The status the connector reported was about the old link: wait for it to report the new one (D-134).
        const status = statusAfterLinkChange(before, after);
        await tx.printer.update({
          where: { id: printerId },
          data: { ...patch, deviceUuid: after.deviceUuid, ...(status ? { ...status, statusChangedAt: now } : {}) },
        });
        const resync = agentsToResync(before, after);
        await this.bumpConfig(tx, resync);
        return { ok: true, printerId, resync };
      }),
    );
  }

  setPrices(tenantId: string, printerId: string, input: PriceListInput): Promise<boolean> {
    return this.tenantDb.run(tenantId, async (tx) => {
      const { count } = await tx.printer.updateMany({ where: { id: printerId }, data: { minimumOrderCents: input.minimumOrderCents } });
      if (count === 0) return false;
      // The whole list is replaced: a combination left out is no longer offered (D-120). Quotes already frozen
      // on orders keep their price (D-031).
      await tx.printerPrice.deleteMany({ where: { printerId } });
      await tx.printerPrice.createMany({ data: input.prices.map((p) => ({ tenantId, printerId, ...p })) });
      return true;
    });
  }

  // ---------- QR (D-119) ----------

  findQrVersion(tenantId: string, printerId: string): Promise<number | null> {
    return this.tenantDb.run(tenantId, async (tx) => {
      const p = await tx.printer.findUnique({ where: { id: printerId }, select: { qrVersion: true } });
      return p?.qrVersion ?? null;
    });
  }

  bumpQrVersion(tenantId: string, printerId: string, maxVersion: number) {
    return this.tenantDb.run(tenantId, async (tx) => {
      const { count } = await tx.printer.updateMany({ where: { id: printerId, qrVersion: { lt: maxVersion } }, data: { qrVersion: { increment: 1 } } });
      const p = await tx.printer.findUnique({ where: { id: printerId }, select: { qrVersion: true } });
      if (!p) return { ok: false as const, reason: 'PRINTER_NOT_FOUND' as const };
      if (count === 0) return { ok: false as const, reason: 'QR_VERSION_EXHAUSTED' as const };
      return { ok: true as const, qrVersion: p.qrVersion };
    });
  }

  // ---------- connectors (D-118) ----------

  listAgents(tenantId: string): Promise<ShopAgent[]> {
    return this.tenantDb.run(tenantId, async (tx) => {
      const agents = await tx.edgeAgent.findMany({
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          name: true,
          location: { select: { id: true, name: true } },
          keyHash: true,
          pairingExpiresAt: true,
          agentVersion: true,
          lastSeenAt: true,
          revokedAt: true,
          printers: { select: { id: true, name: true }, orderBy: { createdAt: 'asc' } },
          createdAt: true,
        },
      });
      // The key hash never leaves this method: the admin only needs to know whether one exists.
      return agents.map(({ keyHash, ...a }) => ({ ...a, paired: keyHash !== null }));
    });
  }

  createAgent(tenantId: string, input: { locationId: string; name: string; pairingCodeHash: string; pairingExpiresAt: Date }) {
    return this.tenantDb.run(tenantId, async (tx) => {
      const location = await tx.location.findUnique({ where: { id: input.locationId }, select: { id: true } });
      if (!location) return { ok: false as const, reason: 'LOCATION_NOT_FOUND' as const };
      const agent = await tx.edgeAgent.create({ data: { tenantId, ...input }, select: { id: true } });
      return { ok: true as const, agentId: agent.id };
    });
  }

  replacePairingCode(tenantId: string, input: { agentId: string; pairingCodeHash: string; pairingExpiresAt: Date }) {
    return this.tenantDb.run(tenantId, async (tx) => {
      // keyHash = null: the installed connector's key stops working now, not when the new one pairs.
      const { count } = await tx.edgeAgent.updateMany({
        where: { id: input.agentId, revokedAt: null },
        data: { keyHash: null, pairingCodeHash: input.pairingCodeHash, pairingExpiresAt: input.pairingExpiresAt },
      });
      if (count > 0) return { ok: true as const };
      const exists = await tx.edgeAgent.findUnique({ where: { id: input.agentId }, select: { id: true } });
      return { ok: false as const, reason: exists ? ('AGENT_REVOKED' as const) : ('AGENT_NOT_FOUND' as const) };
    });
  }

  revokeAgent(tenantId: string, agentId: string, now: Date): Promise<RevokeAgentResult> {
    return this.tenantDb.run(tenantId, async (tx) => {
      const agent = await tx.edgeAgent.findUnique({ where: { id: agentId }, select: { revokedAt: true } });
      if (!agent) return { ok: false, reason: 'AGENT_NOT_FOUND' };
      if (!agent.revokedAt) {
        await tx.edgeAgent.update({ where: { id: agentId }, data: { revokedAt: now, pairingCodeHash: null, pairingExpiresAt: null } });
      }
      // Without a connector, the checkout stops taking orders for them (OFFLINE) until the owner attaches another.
      const { count } = await tx.printer.updateMany({
        where: { agentId },
        data: { agentId: null, status: 'OFFLINE', statusReasons: ['agent-revoked'], statusChangedAt: now },
      });
      const open = await tx.printJob.findMany({ where: { agentId, ...OPEN_JOB }, orderBy: { dispatchedAt: 'asc' }, select: { id: true } });
      return { ok: true, revokedAt: agent.revokedAt ?? now, detachedPrinters: count, openJobIds: open.map((j) => j.id) };
    });
  }

  // ---------- printer discovery (D-132) ----------

  requestDiscovery(
    tenantId: string,
    agentId: string,
    input: { discoveryId: string; probe: readonly string[]; now: Date; onlineSince: Date },
  ): Promise<RequestDiscoveryResult> {
    return this.tenantDb.run(tenantId, async (tx) => {
      // Locked: two clicks at the same time must not start two searches.
      const [locked] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM edge_agents WHERE id = ${agentId}::uuid FOR UPDATE`;
      if (!locked) return { ok: false, reason: 'AGENT_NOT_FOUND' };
      const agent = await tx.edgeAgent.findUniqueOrThrow({ where: { id: agentId }, select: { revokedAt: true, lastSeenAt: true, ...DISCOVERY_SELECT } });
      if (agent.revokedAt) return { ok: false, reason: 'AGENT_REVOKED' };
      // The same rule as agentIsOnline: it does not matter which API instance holds its socket.
      if (!agent.lastSeenAt || agent.lastSeenAt < input.onlineSince) return { ok: false, reason: 'AGENT_OFFLINE' };

      const current = storedDiscovery(agent);
      if (current && discoveryStatus(current, input.now) === 'PENDING') return { ok: true, discovery: current, created: false };
      const started = await tx.edgeAgent.update({
        where: { id: agentId },
        data: {
          discoveryId: input.discoveryId,
          discoveryProbe: [...input.probe],
          discoveryRequestedAt: input.now,
          discoverySentAt: null,
          discoveredAt: null,
          discoveryResult: Prisma.DbNull,
        },
        select: DISCOVERY_SELECT,
      });
      return { ok: true, discovery: storedDiscovery(started)!, created: true };
    });
  }

  findDiscovery(tenantId: string, agentId: string): Promise<{ discovery: StoredDiscovery | null; printers: LinkCandidate[] } | null> {
    return this.tenantDb.run(tenantId, async (tx) => {
      const agent = await tx.edgeAgent.findUnique({ where: { id: agentId }, select: DISCOVERY_SELECT });
      if (!agent) return null;
      const discovery = storedDiscovery(agent);
      // Printers with an address are the only ones a device can be linked to (linkedPrinterFor).
      const printers = discovery?.result
        ? await tx.printer.findMany({
            where: { ippUri: { not: null } },
            orderBy: { createdAt: 'asc' },
            select: { id: true, name: true, agentId: true, ippUri: true, deviceUuid: true },
          })
        : [];
      return { discovery, printers };
    });
  }

  // ---------- helpers ----------

  /** Another printer of the shop (RLS) already linked to this device (D-131). */
  private async deviceTaken(tx: TenantTx, deviceUuid: string | null, exceptPrinterId: string | null): Promise<boolean> {
    if (deviceUuid === null) return false;
    const other = await tx.printer.findFirst({
      where: { deviceUuid, ...(exceptPrinterId ? { id: { not: exceptPrinterId } } : {}) },
      select: { id: true },
    });
    return other !== null;
  }

  /**
   * deviceTaken is checked first; the unique index (tenant_id, device_uuid) catches two links of the same device at
   * the same moment. Caught outside the transaction, which Postgres already aborted. P2002 = unique violation: on
   * printers only device_uuid can collide (ids are UUID v7).
   */
  private async deviceUnique(write: Promise<PrinterWriteResult>): Promise<PrinterWriteResult> {
    try {
      return await write;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return { ok: false, reason: 'DEVICE_ALREADY_LINKED' };
      throw error;
    }
  }

  private async placement(tx: TenantTx, locationId: string, agentId: string | null) {
    const location = await tx.location.findUnique({ where: { id: locationId }, select: { id: true } });
    if (!location) return 'LOCATION_NOT_FOUND' as const;
    const agent = agentId ? await tx.edgeAgent.findUnique({ where: { id: agentId }, select: { locationId: true, revokedAt: true } }) : null;
    return placementProblem(locationId, agentId, agent && { locationId: agent.locationId, revoked: agent.revokedAt !== null });
  }

  /** The connector sees the change on its next config.sync (D-117). Same transaction as the change itself. */
  private async bumpConfig(tx: TenantTx, agentIds: readonly string[]): Promise<void> {
    if (agentIds.length > 0) await tx.edgeAgent.updateMany({ where: { id: { in: [...agentIds] } }, data: { configVersion: { increment: 1 } } });
  }
}
