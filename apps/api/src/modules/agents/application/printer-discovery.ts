import type { DiscoveredPrinter } from '@selfprint/edge-protocol';

/**
 * Printer discovery (D-129 to D-133): the admin asks a connector which printers it sees on the LAN.
 * Pure rules shared by the gateway (deliver the request, store the answer) and the admin (show it).
 */

/**
 * A search with no answer after this long is EXPIRED, and a later answer is ignored. The connector answers within
 * 30 s (PRINTER_DISCOVERY.answerWithinSec); the rest covers delivery on the gateway's tick and the round trips.
 */
export const DISCOVERY_TIMEOUT_SECONDS = 60;

/** PENDING until the answer arrives (DONE) or the time runs out (EXPIRED). DONE and EXPIRED are final. */
export type DiscoveryStatus = 'PENDING' | 'DONE' | 'EXPIRED';

export function discoveryExpiresAt(requestedAt: Date): Date {
  return new Date(requestedAt.getTime() + DISCOVERY_TIMEOUT_SECONDS * 1000);
}

export function discoveryStatus(discovery: { readonly requestedAt: Date; readonly discoveredAt: Date | null }, now: Date): DiscoveryStatus {
  if (discovery.discoveredAt) return 'DONE';
  return now < discoveryExpiresAt(discovery.requestedAt) ? 'PENDING' : 'EXPIRED';
}

/** What the connector answered, as stored in edge_agents.discovery_result. */
export interface DiscoveryResult {
  readonly printers: readonly DiscoveredPrinter[];
  readonly unreachable: readonly string[];
}

/**
 * The answer as it is stored: device uuids in lowercase, as Postgres keeps printers.device_uuid, so the admin can
 * compare them and send them back unchanged to link a printer.
 */
export function normalizeDiscoveryResult(result: DiscoveryResult): DiscoveryResult {
  return {
    printers: result.printers.map((p) => ({ ...p, deviceUuid: p.deviceUuid === null ? null : p.deviceUuid.toLowerCase() })),
    unreachable: [...result.unreachable],
  };
}
