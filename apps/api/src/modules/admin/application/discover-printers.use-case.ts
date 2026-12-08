import { Inject, Injectable } from '@nestjs/common';
import { newId } from '@selfprint/db';
import type { DiscoveredPrinter } from '@selfprint/edge-protocol';
import { ENV, type Env } from '../../../config/env.js';
import { CLOCK, type Clock } from '../../../infrastructure/clock/clock.module.js';
import { onlineSince } from '../../agents/application/agent-liveness.js';
import { AGENT_NOTIFIER, type AgentNotifier } from '../../agents/application/print-job.repository.port.js';
import { discoveryExpiresAt, discoveryStatus, type DiscoveryStatus } from '../../agents/application/printer-discovery.js';
import type { AdminAccess } from './admin-identity.port.js';
import { linkedPrinterFor, type LinkCandidate } from './setup-rules.js';
import { SHOP_SETUP_REPOSITORY, type ShopSetupRepository, type StoredDiscovery } from './shop-setup.repository.port.js';

/** A printer the connector found, and the printer of the shop it is already linked to, if any (D-132). */
export type DiscoveredPrinterView = DiscoveredPrinter & { readonly linkedPrinter: { readonly id: string; readonly name: string } | null };

/** A connector's last search, as the admin shows it (D-132). */
export interface DiscoveryView {
  readonly agentId: string;
  readonly discoveryId: string;
  readonly status: DiscoveryStatus;
  readonly probe: readonly string[];
  readonly requestedAt: Date;
  readonly deliveredAt: Date | null;
  readonly discoveredAt: Date | null;
  readonly expiresAt: Date;
  readonly printers: readonly DiscoveredPrinterView[];
  readonly unreachable: readonly string[];
}

export type RequestDiscoveryOutcome =
  | { readonly ok: true; readonly discovery: DiscoveryView }
  | { readonly ok: false; readonly reason: 'AGENT_NOT_FOUND' | 'AGENT_REVOKED' | 'AGENT_OFFLINE' };

export type CurrentDiscoveryOutcome =
  | { readonly ok: true; readonly discovery: DiscoveryView }
  | { readonly ok: false; readonly reason: 'AGENT_NOT_FOUND' | 'DISCOVERY_NOT_FOUND' };

/**
 * "Search for printers" in the admin (D-129 to D-133): ask a connector which printers it sees on its LAN, and show
 * what it found next to the printers of the shop they are already linked to. Linking one is a normal printer PATCH
 * (ManagePrinters, D-134).
 *
 * The request is stored on the connector's row and the gateway delivers it: at once if its socket is on this
 * instance, otherwise on the next tick of the instance that holds it (the same pattern as config.sync, D-117).
 */
@Injectable()
export class DiscoverPrinters {
  constructor(
    @Inject(SHOP_SETUP_REPOSITORY) private readonly setup: ShopSetupRepository,
    @Inject(AGENT_NOTIFIER) private readonly notifier: AgentNotifier,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /**
   * Starts a search, or returns the one still running (with its own probes). A connector that is revoked, or has not
   * been seen for three heartbeats, cannot search: the shop would wait 60 s for nothing.
   */
  async request(access: AdminAccess, agentId: string, probe: readonly string[]): Promise<RequestDiscoveryOutcome> {
    const now = this.clock.now();
    const result = await this.setup.requestDiscovery(access.tenantId, agentId, {
      discoveryId: newId(),
      probe,
      now,
      onlineSince: onlineSince(now, this.env.AGENT_HEARTBEAT_SECONDS),
    });
    if (!result.ok) return result;
    // After the commit, as config.sync: the gateway reads the request from the database.
    if (result.created) this.notifier.discoveryRequested(agentId);
    return { ok: true, discovery: view(agentId, result.discovery, [], now) };
  }

  async current(access: AdminAccess, agentId: string): Promise<CurrentDiscoveryOutcome> {
    const found = await this.setup.findDiscovery(access.tenantId, agentId);
    if (!found) return { ok: false, reason: 'AGENT_NOT_FOUND' };
    if (!found.discovery) return { ok: false, reason: 'DISCOVERY_NOT_FOUND' };
    return { ok: true, discovery: view(agentId, found.discovery, found.printers, this.clock.now()) };
  }
}

function view(agentId: string, d: StoredDiscovery, printers: readonly LinkCandidate[], now: Date): DiscoveryView {
  return {
    agentId,
    discoveryId: d.discoveryId,
    status: discoveryStatus(d, now),
    probe: d.probe,
    requestedAt: d.requestedAt,
    deliveredAt: d.sentAt,
    discoveredAt: d.discoveredAt,
    expiresAt: discoveryExpiresAt(d.requestedAt),
    printers: (d.result?.printers ?? []).map((p) => ({ ...p, linkedPrinter: linkedPrinterFor(p, agentId, printers) })),
    unreachable: d.result?.unreachable ?? [],
  };
}
