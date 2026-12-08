import { Injectable } from '@nestjs/common';
import type { Prisma } from '@selfprint/db';
import { SystemDb, TenantDb } from '../../../infrastructure/database/database.module.js';
import type {
  AgentIdentity,
  AgentPrinterConfig,
  AgentRepository,
  DiscoveryRequest,
  PrinterReport,
} from '../application/agent.repository.port.js';
import type { DiscoveryResult } from '../application/printer-discovery.js';

@Injectable()
export class PrismaAgentRepository implements AgentRepository {
  constructor(
    private readonly systemDb: SystemDb,
    private readonly tenantDb: TenantDb,
  ) {}

  // ---------- system connection (D-090): unique hash filters only ----------

  redeemPairingCode(input: { codeHash: string; keyHash: string; agentVersion: string; now: Date }): Promise<AgentIdentity | null> {
    return this.systemDb.run(async (tx) => {
      // One UPDATE with every condition: two connectors racing with the same code cannot both win.
      const { count } = await tx.edgeAgent.updateMany({
        where: { pairingCodeHash: input.codeHash, pairingExpiresAt: { gt: input.now }, revokedAt: null },
        data: { keyHash: input.keyHash, pairingCodeHash: null, pairingExpiresAt: null, agentVersion: input.agentVersion },
      });
      if (count === 0) return null;
      const agent = await tx.edgeAgent.findUniqueOrThrow({ where: { keyHash: input.keyHash }, select: { id: true, tenantId: true } });
      return { agentId: agent.id, tenantId: agent.tenantId };
    });
  }

  findByKeyHash(keyHash: string): Promise<AgentIdentity | null> {
    return this.systemDb.run(async (tx) => {
      const agent = await tx.edgeAgent.findUnique({ where: { keyHash }, select: { id: true, tenantId: true, revokedAt: true } });
      return agent && !agent.revokedAt ? { agentId: agent.id, tenantId: agent.tenantId } : null;
    });
  }

  markSilentAgentsOffline(cutoff: Date, now: Date): Promise<number> {
    return this.systemDb.run(async (tx) => {
      const { count } = await tx.printer.updateMany({
        // Only agents that were alive and went quiet. A printer whose agent never connected keeps the status it
        // was created with: OFFLINE by default (schema), or ONLINE in the dev seed so the checkout can be built
        // without a connector (D-092).
        where: { status: { not: 'OFFLINE' }, agent: { is: { lastSeenAt: { lt: cutoff } } } },
        data: { status: 'OFFLINE', statusReasons: ['agent-silent'], statusChangedAt: now },
      });
      return count;
    });
  }

  // ---------- tenant scope ----------

  async recordHello(agent: AgentIdentity, agentVersion: string, now: Date): Promise<void> {
    await this.tenantDb.run(agent.tenantId, (tx) =>
      tx.edgeAgent.update({ where: { id: agent.agentId }, data: { agentVersion, lastSeenAt: now } }),
    );
  }

  async recordHeartbeat(agent: AgentIdentity, printers: readonly PrinterReport[], now: Date): Promise<void> {
    await this.tenantDb.run(agent.tenantId, async (tx) => {
      await tx.edgeAgent.update({ where: { id: agent.agentId }, data: { lastSeenAt: now } });
      for (const p of printers) {
        // agentId in the filter: an agent can only report on its own printers. ippUri: and only on the ones it was
        // told about; an unlinked printer is not in its config.sync, so a report on it is stale (D-131).
        const own = { id: p.printerId, agentId: agent.agentId, ippUri: { not: null } };
        await tx.printer.updateMany({
          where: { ...own, status: { not: p.status } },
          data: { status: p.status, statusChangedAt: now },
        });
        await tx.printer.updateMany({ where: own, data: { statusReasons: [...p.reasons] } });
      }
    });
  }

  loadConfig(agent: AgentIdentity): Promise<{ configVersion: number; printers: AgentPrinterConfig[] }> {
    return this.tenantDb.run(agent.tenantId, async (tx) => {
      const a = await tx.edgeAgent.findUniqueOrThrow({
        where: { id: agent.agentId },
        select: {
          configVersion: true,
          // Only linked printers: one without an address does not exist for the agent (D-131).
          printers: {
            where: { ippUri: { not: null } },
            select: { id: true, name: true, vendor: true, ippUri: true, deviceUuid: true, enabled: true },
            orderBy: { createdAt: 'asc' },
          },
        },
      });
      return {
        configVersion: a.configVersion,
        printers: a.printers.flatMap((p) =>
          p.ippUri === null
            ? []
            : [
                {
                  printerId: p.id,
                  name: p.name,
                  vendor: p.vendor,
                  ippUri: p.ippUri,
                  // Absent rather than null: an agent without the device check never sees the field (D-130).
                  ...(p.deviceUuid ? { deviceUuid: p.deviceUuid } : {}),
                  enabled: p.enabled,
                },
              ],
        ),
      };
    });
  }

  loadSessionState(agent: AgentIdentity) {
    return this.tenantDb.run(agent.tenantId, async (tx) => {
      const a = await tx.edgeAgent.findUnique({
        where: { id: agent.agentId },
        select: { keyHash: true, revokedAt: true, configVersion: true, discoveryId: true },
      });
      return a && { keyHash: a.keyHash, revoked: a.revokedAt !== null, configVersion: a.configVersion, discoveryId: a.discoveryId };
    });
  }

  // ---------- printer discovery (D-133) ----------

  loadDiscoveryRequest(agent: AgentIdentity): Promise<DiscoveryRequest | null> {
    return this.tenantDb.run(agent.tenantId, async (tx) => {
      const a = await tx.edgeAgent.findUnique({
        where: { id: agent.agentId },
        select: { discoveryId: true, discoveryProbe: true, discoveryRequestedAt: true, discoveredAt: true },
      });
      if (!a?.discoveryId || !a.discoveryRequestedAt) return null;
      return { discoveryId: a.discoveryId, probe: a.discoveryProbe, requestedAt: a.discoveryRequestedAt, discoveredAt: a.discoveredAt };
    });
  }

  async markDiscoverySent(agent: AgentIdentity, discoveryId: string, now: Date): Promise<void> {
    await this.tenantDb.run(agent.tenantId, (tx) =>
      tx.edgeAgent.updateMany({ where: { id: agent.agentId, discoveryId, discoverySentAt: null }, data: { discoverySentAt: now } }),
    );
  }

  saveDiscoveryResult(
    agent: AgentIdentity,
    input: { discoveryId: string; result: DiscoveryResult; now: Date; requestedAfter: Date },
  ): Promise<boolean> {
    return this.tenantDb.run(agent.tenantId, async (tx) => {
      // One conditional UPDATE: the first answer to the current, unexpired search wins; anything else changes nothing.
      const { count } = await tx.edgeAgent.updateMany({
        where: { id: agent.agentId, discoveryId: input.discoveryId, discoveredAt: null, discoveryRequestedAt: { gt: input.requestedAfter } },
        data: { discoveredAt: input.now, discoveryResult: input.result as unknown as Prisma.InputJsonValue },
      });
      return count > 0;
    });
  }
}
