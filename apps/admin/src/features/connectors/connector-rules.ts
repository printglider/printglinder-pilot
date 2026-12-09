import {
  PrinterDiscoveryBody,
  type AgentResponse,
  type DiscoveredPrinterResponse,
  type PrinterDiscoveryResponse,
  type RevokeAgentResponse,
} from '@selfprint/api-contract';
import type { ApiErrorCode } from '@/lib/api/client';
import { commonErrorMessage, ERROR_TEXT, type ErrorText } from '@/lib/api/error-messages';

/** A search can start when the connector is online now (D-132). STAFF sees the results but can't start one (D-115). */
export function canSearch(agent: Pick<AgentResponse, 'online' | 'status'>): boolean {
  return agent.online && agent.status !== 'REVOKED';
}

/** Why "Find printers" is off for this connector, in the shop's words. Null when it can search. */
export function searchBlockedReason(agent: Pick<AgentResponse, 'online' | 'status'>): string | null {
  if (canSearch(agent)) return null;
  switch (agent.status) {
    case 'REVOKED':
      return "A revoked connector can't search for printers.";
    case 'WAITING_FOR_PAIRING':
    case 'PAIRING_EXPIRED':
      return "Pair the connector first: type its code in the Self Print program on the shop's PC.";
    case 'PAIRED':
      return "The connector is offline: the shop's PC is off or has no internet.";
  }
}

/** What the connector's status means for the shop, and what to do about it (D-118, D-132). */
export function agentStatusHelp(agent: Pick<AgentResponse, 'online' | 'status'>): string {
  switch (agent.status) {
    case 'WAITING_FOR_PAIRING':
      return "Type the pairing code in the Self Print program on the shop's PC. If you lost it, ask for a new one.";
    case 'PAIRING_EXPIRED':
      return 'The pairing code expired before it was used. Ask for a new one.';
    case 'PAIRED':
      return agent.online
        ? 'Connected: it sends the orders to the printers of its location.'
        : "Offline: the shop's PC is off or has no internet. Its printers take no orders until it's back.";
    case 'REVOKED':
      return "Revoked for good: it can't connect again. Add a new connector to replace it.";
  }
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** The toast after revoking (D-118): what was left without a connector and what now needs a person. */
export function revokeSummary(result: Pick<RevokeAgentResponse, 'detachedPrinters' | 'unfinishedJobs'>): string {
  const parts = ['Connector revoked.'];
  if (result.detachedPrinters > 0) {
    parts.push(`${plural(result.detachedPrinters, 'printer is', 'printers are')} left without a connector.`);
  }
  if (result.unfinishedJobs > 0) {
    parts.push(`${plural(result.unfinishedJobs, 'order needs', 'orders need')} attention.`);
  }
  return parts.join(' ');
}

/** Poll every 2 s while the connector hasn't answered (D-132); stop on DONE or EXPIRED. */
export const DISCOVERY_POLL_MS = 2_000;

export function discoveryRefetchInterval(discovery: Pick<PrinterDiscoveryResponse, 'status'> | undefined): number | false {
  return discovery?.status === 'PENDING' ? DISCOVERY_POLL_MS : false;
}

/**
 * A device can be linked when it isn't linked yet and takes PDF. `acceptsPdf: false` means it can't print Self Print
 * orders (PROTOCOL.md §8), so linking it would only make orders fail (D-144). Null (unknown) is allowed.
 */
export function canLinkDevice(device: Pick<DiscoveredPrinterResponse, 'linkedPrinter' | 'acceptsPdf'>): boolean {
  return device.linkedPrinter === null && device.acceptsPdf !== false;
}

/**
 * The addresses typed for a search: separated by commas, spaces or new lines, repeated ones once. Checked with the
 * contract's PrinterDiscoveryBody (an IP, a host name or an ipp:// address; at most 10).
 */
export function parseProbeInput(text: string): { ok: true; probe: string[] } | { ok: false; message: string } {
  const probe = [...new Set(text.split(/[\s,;]+/).filter((part) => part !== ''))];
  const parsed = PrinterDiscoveryBody.safeParse({ probe });
  if (parsed.success) return { ok: true, probe: parsed.data.probe };
  const issue = parsed.error.issues[0];
  if (issue?.code === 'too_big') return { ok: false, message: 'At most 10 addresses.' };
  const index = issue?.path[1];
  const value = typeof index === 'number' ? probe[index] : undefined;
  return { ok: false, message: value ? `“${value}” isn't an IP address, a host name or an ipp:// address.` : 'Not valid.' };
}

export function createAgentError(code: ApiErrorCode<'createAgent'>): ErrorText {
  switch (code) {
    case 'LOCATION_NOT_FOUND':
      return ERROR_TEXT.chosenLocationNotFound;
    default:
      return commonErrorMessage(code);
  }
}

export function pairingCodeError(code: ApiErrorCode<'newAgentPairingCode'> | ApiErrorCode<'revokeAgent'>): ErrorText {
  switch (code) {
    case 'AGENT_NOT_FOUND':
      return ERROR_TEXT.agentNotFound;
    case 'AGENT_REVOKED':
      return ERROR_TEXT.agentRevokedNoCode;
    default:
      return commonErrorMessage(code);
  }
}

export function discoveryError(code: ApiErrorCode<'requestPrinterDiscovery'> | ApiErrorCode<'getPrinterDiscovery'>): ErrorText {
  switch (code) {
    case 'AGENT_OFFLINE':
      return ERROR_TEXT.agentOffline;
    case 'AGENT_REVOKED':
      return ERROR_TEXT.agentRevoked;
    case 'AGENT_NOT_FOUND':
      return ERROR_TEXT.agentNotFound;
    case 'DISCOVERY_NOT_FOUND':
      return ERROR_TEXT.discoveryNotFound;
    default:
      return commonErrorMessage(code);
  }
}
