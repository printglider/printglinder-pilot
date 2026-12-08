/**
 * Pure rules of the shop setup (block 6b, docs/decisiones/admin.md). No I/O: the repository reads the rows inside
 * its transaction and asks these functions what to do.
 */

/** Why a printer cannot be attached to a connector (D-117). */
export type PlacementProblem = 'AGENT_NOT_FOUND' | 'AGENT_REVOKED' | 'AGENT_IN_OTHER_LOCATION';

/**
 * A connector reaches printers over the shop's LAN, so it can only drive printers of its own location.
 * A revoked connector drives nothing. `agent` is null when the id did not match any connector of the shop.
 */
export function placementProblem(
  printerLocationId: string,
  agentId: string | null,
  agent: { readonly locationId: string; readonly revoked: boolean } | null,
): PlacementProblem | null {
  if (agentId === null) return null;
  if (!agent) return 'AGENT_NOT_FOUND';
  if (agent.revoked) return 'AGENT_REVOKED';
  if (agent.locationId !== printerLocationId) return 'AGENT_IN_OTHER_LOCATION';
  return null;
}

/** The fields of a printer the connector receives in config.sync (PROTOCOL.md, PrinterConfig). */
export interface AgentVisiblePrinter {
  readonly agentId: string | null;
  readonly name: string;
  readonly vendor: string;
  readonly ippUri: string;
  readonly enabled: boolean;
}

/**
 * Connectors whose config.sync changes when a printer goes from `before` (null: it did not exist) to `after`
 * (D-117): the old and the new connector when it moves, its connector when a field it sees changes.
 * Prices and limits are not here: the connector never sees them.
 */
export function agentsToResync(before: AgentVisiblePrinter | null, after: AgentVisiblePrinter): string[] {
  if (!before) return after.agentId ? [after.agentId] : [];
  if (before.agentId !== after.agentId) return [before.agentId, after.agentId].filter((id): id is string => id !== null);
  const changed =
    before.name !== after.name || before.vendor !== after.vendor || before.ippUri !== after.ippUri || before.enabled !== after.enabled;
  return changed && after.agentId ? [after.agentId] : [];
}

/** What the admin shows for a connector (D-118). */
export type AgentStatus = 'WAITING_FOR_PAIRING' | 'PAIRING_EXPIRED' | 'PAIRED' | 'REVOKED';

export function agentStatus(
  agent: { readonly revokedAt: Date | null; readonly paired: boolean; readonly pairingExpiresAt: Date | null },
  now: Date,
): AgentStatus {
  if (agent.revokedAt) return 'REVOKED';
  if (agent.paired) return 'PAIRED';
  return agent.pairingExpiresAt && agent.pairingExpiresAt > now ? 'WAITING_FOR_PAIRING' : 'PAIRING_EXPIRED';
}
