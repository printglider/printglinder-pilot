import { Injectable } from '@nestjs/common';
import { SystemDb, TenantDb } from '../../../infrastructure/database/database.module.js';
import type {
  AgentIdentity,
  AgentPrinterConfig,
  AgentRepository,
  PrinterReport,
} from '../application/agent.repository.port.js';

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
        // agentId in the filter: an agent can only report on its own printers.
        await tx.printer.updateMany({
          where: { id: p.printerId, agentId: agent.agentId, status: { not: p.status } },
          data: { status: p.status, statusChangedAt: now },
        });
        await tx.printer.updateMany({
          where: { id: p.printerId, agentId: agent.agentId },
          data: { statusReasons: [...p.reasons] },
        });
      }
    });
  }

  loadConfig(agent: AgentIdentity): Promise<{ configVersion: number; printers: AgentPrinterConfig[] }> {
    return this.tenantDb.run(agent.tenantId, async (tx) => {
      const a = await tx.edgeAgent.findUniqueOrThrow({
        where: { id: agent.agentId },
        select: {
          configVersion: true,
          printers: { select: { id: true, name: true, vendor: true, ippUri: true, enabled: true }, orderBy: { createdAt: 'asc' } },
        },
      });
      return {
        configVersion: a.configVersion,
        printers: a.printers.map((p) => ({ printerId: p.id, name: p.name, vendor: p.vendor, ippUri: p.ippUri, enabled: p.enabled })),
      };
    });
  }

  loadSessionState(agent: AgentIdentity): Promise<{ keyHash: string | null; revoked: boolean; configVersion: number } | null> {
    return this.tenantDb.run(agent.tenantId, async (tx) => {
      const a = await tx.edgeAgent.findUnique({ where: { id: agent.agentId }, select: { keyHash: true, revokedAt: true, configVersion: true } });
      return a && { keyHash: a.keyHash, revoked: a.revokedAt !== null, configVersion: a.configVersion };
    });
  }
}
