import {
  PrinterDiscoveryBody,
  type AgentResponse,
  type DiscoveredPrinterResponse,
  type PairingCodeResponse,
  type PrinterDiscoveryResponse,
  type RevokeAgentResponse,
} from '@selfprint/api-contract';
import type { ApiErrorCode } from '@/lib/api/client';
import { commonErrorMessage, ERROR_TEXT, type ErrorText } from '@/lib/api/error-messages';
import { formatAgo, formatTime } from '@/lib/format';
import type { Glyph } from '@/lib/glyph';
import type { Tone } from '@/lib/tone';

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
      return "Pair the connector first: paste its code in the PrintGlider connector on the shop's PC.";
    case 'PAIRED':
      return "The connector is offline: the shop's PC is off or has no internet.";
  }
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** The next step a connector's row offers: find its printers, get a pairing code, or just open it. */
export type ConnectorNextStep = 'find' | 'code' | 'open';

/** Where a connector stands: the states the shop tells apart. */
export type ConnectorKind = 'online' | 'offline' | 'waiting' | 'expired' | 'revoked';

export interface ConnectorState {
  readonly kind: ConnectorKind;
  readonly tone: Tone;
  /** What the state means, in one picture (D-157). */
  readonly glyph: Glyph;
  /** Connected right now: the light of its PC drawing beats (D-157). */
  readonly live: boolean;
  readonly label: string;
  readonly detail: string;
  readonly next: ConnectorNextStep;
  /** Short words for a sentence about it: "Gables PC is waiting to pair". */
  readonly phrase: string;
}

const CODE_EXPIRED: ConnectorState = {
  kind: 'expired',
  tone: 'idle',
  glyph: 'expired',
  live: false,
  label: 'Code expired',
  detail: 'Get a new pairing code to finish.',
  next: 'code',
  phrase: 'needs a new code',
};

/**
 * A connector's state as the shop reads it, with its next step. A code still WAITING_FOR_PAIRING after its expiry
 * reads as expired: the API only renames it on its next sweep (D-118).
 */
export function connectorState(agent: Pick<AgentResponse, 'status' | 'online' | 'pairingExpiresAt'>, now: number): ConnectorState {
  switch (agent.status) {
    case 'PAIRED':
      return agent.online
        ? { kind: 'online', tone: 'ok', glyph: 'online', live: true, label: 'Online', detail: 'Sending orders to its printers.', next: 'find', phrase: 'is online' }
        : {
            kind: 'offline',
            tone: 'bad',
            glyph: 'offline',
            live: false,
            label: 'Offline',
            detail: "The shop's PC is off or has no internet. Its printers take no orders.",
            next: 'open',
            phrase: 'is offline',
          };
    case 'WAITING_FOR_PAIRING':
      if (agent.pairingExpiresAt === null || Date.parse(agent.pairingExpiresAt) > now) {
        return {
          kind: 'waiting',
          tone: 'idle',
          glyph: 'waiting',
          live: false,
          label: 'Waiting to pair',
          detail: "Paste its code in the connector on the shop's PC.",
          next: 'code',
          phrase: 'is waiting to pair',
        };
      }
      return CODE_EXPIRED;
    case 'PAIRING_EXPIRED':
      return CODE_EXPIRED;
    case 'REVOKED':
      return { kind: 'revoked', tone: 'idle', glyph: 'revoked', live: false, label: 'Revoked', detail: "It can't connect again.", next: 'open', phrase: 'is revoked' };
  }
}

/** How many connectors are online, offline and still to pair. Revoked ones are left out: they are gone for good. */
export function connectorCounts(
  agents: readonly Pick<AgentResponse, 'status' | 'online' | 'pairingExpiresAt'>[],
  now: number,
): { active: number; online: number; offline: number; toPair: number } {
  const kinds = agents.map((agent) => connectorState(agent, now).kind).filter((kind) => kind !== 'revoked');
  const online = kinds.filter((kind) => kind === 'online').length;
  const offline = kinds.filter((kind) => kind === 'offline').length;
  return { active: kinds.length, online, offline, toPair: kinds.length - online - offline };
}

/**
 * How long a pairing code works: the API's PAIRING_CODE_TTL_MINUTES, as its contract states it. Only for the words
 * on screen; the countdown reads the code's own expiresAt.
 */
export const PAIRING_CODE_MINUTES = 15;

/**
 * What a new pairing code stops, said before it is issued (D-118): the PC paired now (its key stops at once) or the
 * code still valid. Null when nothing stops: the last code ran out, so the new one is issued without asking.
 */
export function newCodeWarning(agent: Pick<AgentResponse, 'status' | 'online' | 'pairingExpiresAt'>, now: number): { text: string; destructive: boolean } | null {
  if (agent.status === 'PAIRED') {
    return {
      text: 'The connector installed now stops working at once, and its printers take no orders until you paste the new code on a PC.',
      destructive: true,
    };
  }
  if (connectorState(agent, now).kind === 'waiting') return { text: 'The code you have now stops working.', destructive: false };
  return null;
}

/**
 * The connectors after a new code: that one waits for it from now on, as the API already has it (its key stopped
 * working). Written to the list at once, so nothing reads an older "Paired" while the code is on screen.
 */
export function withNewCode<A extends Pick<AgentResponse, 'id' | 'status' | 'pairingExpiresAt'>>(
  agents: readonly A[],
  pairing: Pick<PairingCodeResponse, 'agentId' | 'expiresAt'>,
): A[] {
  return agents.map((agent) => (agent.id === pairing.agentId ? { ...agent, status: 'WAITING_FOR_PAIRING', pairingExpiresAt: pairing.expiresAt } : agent));
}

/**
 * The line under a connector's state: when it was last seen, or until when its code works. Other states keep
 * their own line (connectorState).
 */
export function connectorDetail(agent: Pick<AgentResponse, 'status' | 'online' | 'pairingExpiresAt' | 'lastSeenAt'>, now: number): string {
  const state = connectorState(agent, now);
  if (state.kind === 'online') return agent.lastSeenAt ? `Seen ${formatAgo(agent.lastSeenAt, now)}.` : state.detail;
  if (state.kind === 'offline') return agent.lastSeenAt ? `Last seen ${formatAgo(agent.lastSeenAt, now)}. ${state.detail}` : state.detail;
  if (state.kind === 'waiting' && agent.pairingExpiresAt) return `Its code works until ${formatTime(agent.pairingExpiresAt)}.`;
  return state.detail;
}

/** The connectors in the list: the active ones as the API gives them, the revoked ones last. */
export function connectorsForList<A extends Pick<AgentResponse, 'status'>>(agents: readonly A[]): A[] {
  return [...agents.filter((agent) => agent.status !== 'REVOKED'), ...agents.filter((agent) => agent.status === 'REVOKED')];
}

/** What revoking a connector does, said before it happens (D-118): a paired one leaves printers and orders behind. */
export function revokeConsequences(agent: Pick<AgentResponse, 'status' | 'printers' | 'location'>): string[] {
  if (agent.status !== 'PAIRED') return ['Its pairing code stops working right away.', 'You can add a connector again at any time.'];
  const count = agent.printers.length;
  return [
    count === 0
      ? 'It stops sending orders at once.'
      : `${count === 1 ? 'Its printer takes' : `Its ${count} printers take`} no orders until you link ${count === 1 ? 'it' : 'them'} to another connector at ${agent.location.name}.`,
    "Orders it hasn't finished move to Needs you, so you decide about their money.",
    'It can never connect again. To use this PC again, add it as a new connector.',
  ];
}

/**
 * The link to a found printer's own settings page. The host comes from the shop's network: untrusted. Only a bare
 * IPv4 address or host name (optionally with a port) becomes a link, rebuilt from the parsed URL; anything else
 * stays text.
 */
export function printerSettingsUrl(host: string): string | null {
  if (!/^[A-Za-z0-9.-]{1,253}(:\d{1,5})?$/.test(host)) return null;
  try {
    const url = new URL(`http://${host}`);
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
    return `${url.protocol}//${url.host}`;
  } catch {
    return null;
  }
}

const KIND_RANK: Record<ConnectorKind, number> = { online: 0, offline: 1, waiting: 2, expired: 3, revoked: 4 };

/** The connector that serves a location: an online one first, then the others; never a revoked one. */
export function locationConnector<A extends Pick<AgentResponse, 'status' | 'online' | 'pairingExpiresAt' | 'location'>>(
  agents: readonly A[],
  locationId: string,
  now: number,
): A | null {
  const ranked = agents
    .filter((agent) => agent.location.id === locationId && agent.status !== 'REVOKED')
    .map((agent, i) => ({ agent, i, rank: KIND_RANK[connectorState(agent, now).kind] }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i);
  return ranked[0]?.agent ?? null;
}

/**
 * What an empty location says (D-153). Its one step is always "Add printer": that dialog sets up and pairs the
 * connector, searches when it is online, and takes a typed address or "link later" when it isn't.
 */
export function emptyLocationHint(connector: { name: string; kind: ConnectorKind } | null): string {
  if (!connector) return 'No printers here yet. Add them now and link them once a connector is set up on a PC here.';
  switch (connector.kind) {
    case 'online':
      return `No printers here yet. ${connector.name} can look for them on its network.`;
    case 'offline':
      return `No printers here yet. ${connector.name} is offline: you can still add one by its address.`;
    default:
      return `No printers here yet. Pair ${connector.name} to look for them, or add one by its address.`;
  }
}

/**
 * Why a location's connector matters right now, said where printers are added and linked (D-153). Null when it is
 * online: then there is nothing to explain.
 */
export function connectorHelp(connector: { name: string; kind: ConnectorKind } | null, locationName: string): string | null {
  if (!connector) {
    return `A connector is a small program on a PC at ${locationName} that stays on: it finds the printers there and sends them each order. Download it on that PC, then set it up here to get its pairing code.`;
  }
  switch (connector.kind) {
    case 'online':
      return null;
    case 'offline':
      return `${connector.name} is offline: its PC is off or has no internet. Turn it on to search for printers or check an address.`;
    case 'waiting':
      return `Paste its pairing code in the connector on the PC at ${locationName}. Once it is paired, it can look for printers.`;
    case 'expired':
      return `Its pairing code ran out. Get a new one and paste it in the connector on the PC at ${locationName}.`;
    case 'revoked':
      return `${connector.name} can't connect again. Set up a new connector at ${locationName}.`;
  }
}

/** The connectors line of the menu: how many are online, offline and waiting to pair. Revoked ones don't count. */
export function connectorsSummary(agents: readonly Pick<AgentResponse, 'status' | 'online' | 'pairingExpiresAt'>[], now: number): { tone: Tone; text: string } {
  const active = agents.filter((agent) => agent.status !== 'REVOKED');
  if (active.length === 0) return { tone: 'idle', text: 'No connectors yet' };
  const { online, offline, toPair } = connectorCounts(active, now);
  const parts = (
    [
      [online, 'online'],
      [offline, 'offline'],
      [toPair, 'to pair'],
    ] as const
  ).filter(([count]) => count > 0);
  // The first part names the thing and agrees with its own number: "1 connector online, 2 to pair".
  const text = parts
    .map(([count, state], i) => (i === 0 ? `${count} ${count === 1 ? 'connector' : 'connectors'} ${state}` : `${count} ${state}`))
    .join(', ');
  const tone: Tone = offline > 0 ? 'bad' : online === 0 ? 'idle' : toPair > 0 ? 'warn' : 'ok';
  return { tone, text };
}

/** One line about the connectors for the overview: all fine, or the first two that need something. */
export function connectorsNote(agents: readonly Pick<AgentResponse, 'name' | 'status' | 'online' | 'pairingExpiresAt'>[], now: number): string {
  const active = agents.filter((agent) => agent.status !== 'REVOKED');
  if (active.length === 0) return 'Add one on a PC at each location.';
  const needing = active.filter((agent) => connectorState(agent, now).kind !== 'online');
  if (needing.length === 0) return active.length === 1 ? 'It is sending orders.' : 'All of them are sending orders.';
  const named = needing.slice(0, 2).map((agent) => `${agent.name} ${connectorState(agent, now).phrase}.`);
  const more = needing.length - named.length;
  if (more > 0) named.push(`${more} more ${more === 1 ? 'needs' : 'need'} a look.`);
  return named.join(' ');
}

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
 * A device can be linked when it isn't linked yet and takes PDF. `acceptsPdf: false` means it can't print PrintGlider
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
