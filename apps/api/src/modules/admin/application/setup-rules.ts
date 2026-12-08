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

/** What links a printer of the admin to a device of the LAN (D-131): its connector, the address and the device. */
export interface PrinterLink {
  readonly agentId: string | null;
  readonly ippUri: string | null;
  readonly deviceUuid: string | null;
}

/**
 * Linked: it has a connector and an address. Only then is it in its connector's config.sync and does it take orders
 * (D-131). The device uuid is optional: without it the connector simply does not check the device (D-130).
 */
export function isLinked(printer: Pick<PrinterLink, 'agentId' | 'ippUri'>): boolean {
  return printer.agentId !== null && printer.ippUri !== null;
}

/** The fields of a printer the connector receives in config.sync (PROTOCOL.md, PrinterConfig). */
export interface AgentVisiblePrinter extends PrinterLink {
  readonly name: string;
  readonly vendor: string;
  readonly enabled: boolean;
}

/**
 * Connectors whose config.sync changes when a printer goes from `before` (null: it did not exist) to `after`
 * (D-117): the old and the new connector when it moves, its connector when a field it sees changes.
 * A printer that is not linked is not in any config.sync (D-131): linking it or unlinking it counts as a move.
 * Prices and limits are not here: the connector never sees them.
 */
export function agentsToResync(before: AgentVisiblePrinter | null, after: AgentVisiblePrinter): string[] {
  const seenBy = (p: AgentVisiblePrinter | null) => (p && isLinked(p) ? p.agentId : null);
  const was = seenBy(before);
  const is = seenBy(after);
  if (was !== is) return [was, is].filter((id): id is string => id !== null);
  if (!before || is === null) return [];
  const changed =
    before.name !== after.name ||
    before.vendor !== after.vendor ||
    before.ippUri !== after.ippUri ||
    before.deviceUuid !== after.deviceUuid ||
    before.enabled !== after.enabled;
  return changed ? [is] : [];
}

/**
 * The device uuid after a change (D-134). The device belongs to the address it was found at:
 * - the body sends deviceUuid: that one, in lowercase as Postgres stores it (the contract checks it comes with an address);
 * - the address changes (to another one, or to null) and the body says nothing about the device: cleared, because the
 *   old device is not known to be at the new address;
 * - otherwise (the same address sent again, or no address in the body): kept.
 */
export function nextDeviceUuid(
  before: Pick<PrinterLink, 'ippUri' | 'deviceUuid'>,
  patch: { readonly ippUri?: string | null; readonly deviceUuid?: string | null },
): string | null {
  if (patch.deviceUuid !== undefined) return patch.deviceUuid === null ? null : patch.deviceUuid.toLowerCase();
  if (patch.ippUri !== undefined && patch.ippUri !== before.ippUri) return null;
  return before.deviceUuid;
}

/** statusReasons of a printer that has no connector or no address (D-131). */
export const NOT_LINKED_REASON = 'not-linked';
/** statusReasons of a printer linked anew, until its connector reports the device (D-134). */
export const LINK_CHANGED_REASON = 'link-changed';

/**
 * The status a printer gets when its link changes (D-134), or null if it keeps the one it has. The status the
 * connector reported was about the old device; until it reports the new one, the printer is OFFLINE and takes no
 * orders. A new printer is OFFLINE anyway (D-117): only the reason is set.
 */
export function statusAfterLinkChange(before: PrinterLink | null, after: PrinterLink): { status: 'OFFLINE'; statusReasons: string[] } | null {
  const reasons = [isLinked(after) ? LINK_CHANGED_REASON : NOT_LINKED_REASON];
  if (!before) return { status: 'OFFLINE', statusReasons: isLinked(after) ? [] : reasons };
  const same = before.agentId === after.agentId && before.ippUri === after.ippUri && before.deviceUuid === after.deviceUuid;
  return same ? null : { status: 'OFFLINE', statusReasons: reasons };
}

/** A printer of the shop, as discovery results are compared with it. */
export interface LinkCandidate extends PrinterLink {
  readonly id: string;
  readonly name: string;
}

/**
 * The printer of the shop already linked to a device the connector found, or null (D-132):
 * - by device uuid, in the whole shop: a device is linked to one printer at most (unique index);
 * - else by address, among the printers of the same connector: another location may use the same private IP, and
 *   a printer whose device has another uuid is not this one (the address went to another device).
 */
export function linkedPrinterFor(
  found: { readonly uri: string; readonly deviceUuid: string | null },
  agentId: string,
  printers: readonly LinkCandidate[],
): { id: string; name: string } | null {
  const byDevice = found.deviceUuid === null ? undefined : printers.find((p) => p.deviceUuid === found.deviceUuid);
  const match =
    byDevice ??
    printers.find((p) => p.agentId === agentId && p.ippUri === found.uri && (p.deviceUuid === null || found.deviceUuid === null));
  return match ? { id: match.id, name: match.name } : null;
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
