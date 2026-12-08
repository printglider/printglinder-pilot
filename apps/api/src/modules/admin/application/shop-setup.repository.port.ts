import type { ColorMode, PaperSize } from '@selfprint/domain';
import type { DiscoveryResult } from '../../agents/application/printer-discovery.js';
import type { LinkCandidate, PlacementProblem } from './setup-rules.js';

/**
 * Persistence of the shop setup (block 6b): the shop, its locations, printers, prices, QR versions and connectors.
 * Every method runs in the shop's RLS scope (TenantDb): the guard already checked the caller belongs to it (D-112),
 * and an id from another shop simply is not found.
 */

export type PrinterVendor = 'KYOCERA' | 'KONICA_MINOLTA' | 'OTHER';

export interface ShopProfile {
  readonly id: string;
  readonly name: string;
  readonly status: 'ONBOARDING' | 'ACTIVE' | 'SUSPENDED';
  readonly notificationEmail: string;
  readonly plan: { readonly code: string; readonly name: string };
}

/** What the shop may change about itself. Plan, commission and status are the platform's (D-116). */
export interface ShopPatch {
  readonly name?: string;
  readonly notificationEmail?: string;
}

export interface LocationFields {
  readonly name: string;
  readonly address: string;
  readonly city: string;
  readonly state: string;
  readonly zip: string;
  readonly county: string;
  readonly timezone: string;
}

export interface ShopLocation extends LocationFields {
  readonly id: string;
  readonly createdAt: Date;
}

export interface PrinterPrice {
  readonly paperSize: PaperSize;
  readonly colorMode: ColorMode;
  readonly perImpressionCents: number;
}

export interface ShopPrinter {
  readonly id: string;
  readonly name: string;
  readonly vendor: PrinterVendor;
  readonly model: string | null;
  /** Null: not linked to a device yet (D-131). */
  readonly ippUri: string | null;
  readonly deviceUuid: string | null;
  readonly enabled: boolean;
  /** Reported by the connector's heartbeat (D-092), never set by the admin. */
  readonly status: 'ONLINE' | 'OFFLINE' | 'ERROR';
  readonly statusReasons: readonly string[];
  readonly statusChangedAt: Date | null;
  readonly location: { readonly id: string; readonly name: string };
  readonly agent: { readonly id: string; readonly name: string } | null;
  readonly qrVersion: number;
  readonly minimumOrderCents: number;
  readonly maxPages: number;
  readonly maxCopies: number;
  readonly prices: readonly PrinterPrice[];
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface PrinterFields {
  readonly locationId: string;
  readonly agentId: string | null;
  readonly name: string;
  readonly vendor: PrinterVendor;
  readonly model: string | null;
  readonly ippUri: string | null;
  /** Only with an ippUri (the contract checks it). See nextDeviceUuid for how a PATCH changes it (D-134). */
  readonly deviceUuid: string | null;
  readonly enabled: boolean;
  readonly maxPages: number;
  readonly maxCopies: number;
}

export type PrinterWriteResult =
  | { readonly ok: true; readonly printerId: string; /** Connectors whose config_version went up (D-117). */ readonly resync: readonly string[] }
  | {
      readonly ok: false;
      readonly reason: 'PRINTER_NOT_FOUND' | 'LOCATION_NOT_FOUND' | 'PRINTER_HAS_OPEN_JOBS' | 'DEVICE_ALREADY_LINKED' | PlacementProblem;
    };

/** The last printer discovery of a connector, as stored in edge_agents (D-131). */
export interface StoredDiscovery {
  readonly discoveryId: string;
  readonly probe: readonly string[];
  readonly requestedAt: Date;
  /** When printers.discover first left for the connector. */
  readonly sentAt: Date | null;
  readonly discoveredAt: Date | null;
  /** Null until the connector answers. */
  readonly result: DiscoveryResult | null;
}

export type RequestDiscoveryResult =
  | { readonly ok: true; readonly discovery: StoredDiscovery; /** False: a search was already PENDING and is returned as it is. */ readonly created: boolean }
  | { readonly ok: false; readonly reason: 'AGENT_NOT_FOUND' | 'AGENT_REVOKED' | 'AGENT_OFFLINE' };

export interface PriceListInput {
  readonly minimumOrderCents: number;
  readonly prices: readonly PrinterPrice[];
}

export interface ShopAgent {
  readonly id: string;
  readonly name: string;
  readonly location: { readonly id: string; readonly name: string };
  /** A key is stored: a connector redeemed the last pairing code. */
  readonly paired: boolean;
  readonly pairingExpiresAt: Date | null;
  readonly agentVersion: string | null;
  readonly lastSeenAt: Date | null;
  readonly revokedAt: Date | null;
  readonly printers: readonly { readonly id: string; readonly name: string }[];
  readonly createdAt: Date;
}

export type RevokeAgentResult =
  | {
      readonly ok: true;
      readonly revokedAt: Date;
      /** Printers that lost their connector (now OFFLINE, without one). */
      readonly detachedPrinters: number;
      /** Jobs the connector had not finished: they may or may not have printed (D-118). */
      readonly openJobIds: readonly string[];
    }
  | { readonly ok: false; readonly reason: 'AGENT_NOT_FOUND' };

export interface ShopSetupRepository {
  getShop(tenantId: string): Promise<ShopProfile>;
  updateShop(tenantId: string, patch: ShopPatch): Promise<ShopProfile>;

  listLocations(tenantId: string): Promise<ShopLocation[]>;
  createLocation(tenantId: string, fields: LocationFields): Promise<ShopLocation>;
  /** Null when the location is not this shop's. */
  updateLocation(tenantId: string, locationId: string, patch: Partial<LocationFields>): Promise<ShopLocation | null>;

  listPrinters(tenantId: string): Promise<ShopPrinter[]>;
  findPrinter(tenantId: string, printerId: string): Promise<ShopPrinter | null>;
  /**
   * Creates or changes a printer and, in the same transaction, bumps config_version of every connector whose
   * config.sync changes (agentsToResync, D-117). Placement rules: placementProblem. Moving a printer to another
   * connector while it has unfinished jobs is refused (PRINTER_HAS_OPEN_JOBS). A device uuid already linked to another
   * printer of the shop is refused (DEVICE_ALREADY_LINKED). A new link makes it OFFLINE until its connector reports
   * the device (statusAfterLinkChange, D-134).
   */
  createPrinter(tenantId: string, fields: PrinterFields): Promise<PrinterWriteResult>;
  updatePrinter(tenantId: string, printerId: string, patch: Partial<PrinterFields>, now: Date): Promise<PrinterWriteResult>;
  /** Replaces the whole price list and the minimum order (D-120). False when the printer is not this shop's. */
  setPrices(tenantId: string, printerId: string, input: PriceListInput): Promise<boolean>;

  /** printers.qr_version, the version a valid sticker must carry (D-042). */
  findQrVersion(tenantId: string, printerId: string): Promise<number | null>;
  /** qr_version + 1: every sticker printed so far stops working (D-119). */
  bumpQrVersion(tenantId: string, printerId: string, maxVersion: number): Promise<{ ok: true; qrVersion: number } | { ok: false; reason: 'PRINTER_NOT_FOUND' | 'QR_VERSION_EXHAUSTED' }>;

  listAgents(tenantId: string): Promise<ShopAgent[]>;
  /** A new connector waiting for its pairing code (only the hash is stored, D-091). */
  createAgent(
    tenantId: string,
    input: { locationId: string; name: string; pairingCodeHash: string; pairingExpiresAt: Date },
  ): Promise<{ ok: true; agentId: string } | { ok: false; reason: 'LOCATION_NOT_FOUND' }>;
  /** A new pairing code for an existing connector. Its current key stops working at once (D-118). */
  replacePairingCode(
    tenantId: string,
    input: { agentId: string; pairingCodeHash: string; pairingExpiresAt: Date },
  ): Promise<{ ok: true } | { ok: false; reason: 'AGENT_NOT_FOUND' | 'AGENT_REVOKED' }>;
  /**
   * Revokes a connector for good, in one transaction: revoked_at (kept if already set, so it can be called again),
   * no pending pairing code, and its printers detached and OFFLINE. Returns its unfinished jobs (D-118).
   */
  revokeAgent(tenantId: string, agentId: string, now: Date): Promise<RevokeAgentResult>;

  /**
   * Starts a printer discovery on a connector (D-132), with its row locked so two clicks cannot start two: a revoked
   * connector, or one not seen since \`onlineSince\`, cannot search. If its last search is still PENDING, that one is
   * returned unchanged (its probes included). Otherwise the new one replaces it: only the last search is kept.
   */
  requestDiscovery(
    tenantId: string,
    agentId: string,
    input: { discoveryId: string; probe: readonly string[]; now: Date; onlineSince: Date },
  ): Promise<RequestDiscoveryResult>;

  /**
   * The connector's last discovery (null if it never searched) and the shop's printers with an address, to tell
   * which discovered devices are already linked (linkedPrinterFor). Null when the connector is not this shop's.
   */
  findDiscovery(tenantId: string, agentId: string): Promise<{ discovery: StoredDiscovery | null; printers: LinkCandidate[] } | null>;
}

export const SHOP_SETUP_REPOSITORY = Symbol('SHOP_SETUP_REPOSITORY');
