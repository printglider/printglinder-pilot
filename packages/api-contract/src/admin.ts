import { DEFAULT_PRINT_LIMITS, SHOP_SETTING_BOUNDS, type ShopSetting } from '@selfprint/domain';
import { z } from 'zod';
import { Cents, ColorMode, IsoDateTime, OrderStatus, PaperSize, PaymentStatus, PrinterStatus, Ref, Uuid } from './common.ts';

/**
 * The shop's panel: what the admin sends and receives (docs/decisiones/admin.md, D-111 to D-120).
 * Request bodies are strict (D-067): an unknown field is a 400, so a typo never passes silently.
 */

export const AdminRole = z.enum(['OWNER', 'STAFF']).meta({ id: 'AdminRole', description: 'STAFF reads everything and resolves orders; only OWNER changes the setup (D-115).' });
export const ShopStatus = z.enum(['ONBOARDING', 'ACTIVE', 'SUSPENDED']).meta({ id: 'ShopStatus' });
export const PrinterVendor = z.enum(['KYOCERA', 'KONICA_MINOLTA', 'OTHER']).meta({ id: 'PrinterVendor' });
export const AgentStatus = z.enum(['WAITING_FOR_PAIRING', 'PAIRING_EXPIRED', 'PAIRED', 'REVOKED']).meta({ id: 'AgentStatus' });
export const PrintJobState = z
  .enum(['DISPATCHED', 'RECEIVED', 'DOWNLOADING', 'SUBMITTED', 'PRINTING', 'DONE', 'FAILED', 'UNKNOWN', 'REJECTED'])
  .meta({ id: 'PrintJobState', description: 'One print attempt, as the connector reported it (PROTOCOL.md).' });
export const ResolutionAction = z.enum(['CAPTURE', 'VOID', 'REPRINT']).meta({ id: 'ResolutionAction' });

// ---------- GET /admin/me ----------

export const AdminMeResponse = z
  .strictObject({
    user: z.strictObject({ id: Uuid, email: z.string() }),
    tenants: z.array(z.strictObject({ id: Uuid, name: z.string(), role: AdminRole })).describe('The shops this person can manage, to pick one.'),
  })
  .meta({ id: 'AdminMeResponse' });

// ---------- GET …/attention (D-114) ----------

const AttentionItem = z.strictObject({
  count: z.int().min(0),
  orderIds: z.array(Uuid).describe('Up to 10, oldest first. Open each one with GET …/orders/:orderId.'),
});

export const AttentionResponse = z
  .strictObject({
    awaitingDecision: AttentionItem.describe('NEEDS_ATTENTION or PARTIAL with the money held: capture, void or reprint.'),
    authorizationsExpiring: AttentionItem.describe('Held for 5 days or more: decide now or the money is lost.'),
    settlementsFailed: AttentionItem.describe('Captures or voids that gave up after their last retry.'),
    documentsStuck: AttentionItem.describe('Uploaded files the doc-worker has not finished.'),
    jobsUnacknowledged: AttentionItem.describe('Print jobs the connector never acknowledged.'),
  })
  .meta({ id: 'AttentionResponse', description: 'What needs a person in this shop (D-114).' });

// ---------- GET …/orders/:orderId and its resolution (D-113) ----------

export const AdminOrderResponse = z
  .strictObject({
    id: Uuid,
    shortCode: z.string().length(6),
    status: OrderStatus,
    totalCents: Cents.nullable(),
    impressions: z.int().min(0).nullable(),
    printer: Ref,
    createdAt: IsoDateTime,
    isTest: z.boolean().describe('A test page printed from the admin (D-149): no customer and no payment, never a sale.'),
    payment: z
      .strictObject({
        status: PaymentStatus,
        amountCents: Cents,
        authorizedAt: IsoDateTime.nullable(),
        settling: z.boolean().describe('A capture or void is already on its way (D-101).'),
      })
      .nullable(),
    jobs: z.array(
      z.strictObject({
        attempt: z.int().min(1),
        state: PrintJobState,
        expectedImpressions: z.int().min(0),
        impressionsCompleted: z.int().min(0).nullable(),
        errorCode: z.string().nullable(),
        dispatchedAt: IsoDateTime,
      }),
    ),
    history: z.array(
      z.strictObject({
        from: OrderStatus.nullable(),
        to: OrderStatus,
        actor: z.string().describe('Who changed it, e.g. customer-payment, agent:<id> or user:<id>.'),
        reason: z.string().nullable(),
        at: IsoDateTime,
      }),
    ),
  })
  .meta({ id: 'AdminOrderResponse', description: 'Everything needed to decide: order, payment, print attempts and history.' });

export const ResolutionBody = z.strictObject({ action: ResolutionAction }).meta({ id: 'ResolutionBody' });

export const ResolutionResponse = z
  .strictObject({ orderId: Uuid, status: OrderStatus.describe('The order after the decision; the money moves shortly after.') })
  .meta({ id: 'ResolutionResponse' });

// ---------- the shop and its locations (D-116) ----------

const Name = z.string().trim().min(1).max(100);

/** A PATCH must change something. */
const notEmpty = (value: object) => Object.keys(value).length > 0;
const NOTHING_TO_CHANGE = { message: 'send at least one field to change' };

export const ShopResponse = z
  .strictObject({
    id: Uuid,
    name: z.string(),
    status: ShopStatus,
    notificationEmail: z.string(),
    plan: z.strictObject({ code: z.string(), name: z.string() }),
  })
  .meta({ id: 'ShopResponse' });

export const ShopPatchBody = z
  .strictObject({ name: Name.optional(), notificationEmail: z.email().max(254).optional() })
  .refine(notEmpty, NOTHING_TO_CHANGE)
  .meta({ id: 'ShopPatchBody', description: 'Plan, commission, payment provider and status belong to the platform: sending them is a 400.' });

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const LocationFields = {
  name: Name,
  address: z.string().trim().min(1).max(200),
  city: Name,
  /** USPS state code: the sales tax depends on it and on the county (D-063). */
  state: z.string().regex(/^[A-Z]{2}$/, 'two capital letters, e.g. FL'),
  zip: z.string().regex(/^\d{5}(-\d{4})?$/, 'a US ZIP code, e.g. 33131'),
  county: Name,
  timezone: z.string().max(64).refine(isTimeZone, 'an IANA time zone, e.g. America/New_York'),
};

export const LocationResponse = z
  .strictObject({
    id: Uuid,
    name: z.string(),
    address: z.string(),
    city: z.string(),
    state: z.string(),
    zip: z.string(),
    county: z.string(),
    timezone: z.string(),
    createdAt: IsoDateTime,
  })
  .meta({ id: 'LocationResponse' });
export const LocationListResponse = z.array(LocationResponse).meta({ id: 'LocationListResponse' });

export const LocationCreateBody = z
  .strictObject({ ...LocationFields, timezone: LocationFields.timezone.default('America/New_York') })
  .meta({ id: 'LocationCreateBody' });

export const LocationPatchBody = z.strictObject(LocationFields).partial().refine(notEmpty, NOTHING_TO_CHANGE).meta({ id: 'LocationPatchBody' });

// ---------- printers (D-117) and prices (D-120) ----------

/** Bounds against typos, shared with the admin form (SHOP_SETTING_BOUNDS in @selfprint/domain, D-120). */
const bounded = (setting: ShopSetting) => z.int().min(SHOP_SETTING_BOUNDS[setting].min).max(SHOP_SETTING_BOUNDS[setting].max);

const PrinterPrice = z.strictObject({ paperSize: PaperSize, colorMode: ColorMode, perImpressionCents: bounded('perImpressionCents') });

export const PrinterResponse = z
  .strictObject({
    id: Uuid,
    name: z.string(),
    vendor: PrinterVendor,
    model: z.string().nullable(),
    ippUri: z.string().nullable().describe('Address of the linked device. Null: not linked yet (D-131).'),
    deviceUuid: z.string().nullable().describe('IPP printer-uuid of the linked device, lowercase. Null: no device check (D-130).'),
    linked: z
      .boolean()
      .describe('Has a connector and an address: the only state in which it takes orders (D-131). False: show it as not linked.'),
    enabled: z.boolean(),
    status: PrinterStatus.describe('Reported by the connector (D-092), never set by the admin. OFFLINE while not linked.'),
    statusReasons: z.array(z.string()).describe('Raw IPP printer-state-reasons, e.g. media-empty.'),
    statusChangedAt: IsoDateTime.nullable(),
    location: Ref,
    agent: Ref.nullable().describe('Null: no connector, so the printer takes no orders.'),
    qrVersion: z.int().min(1),
    minimumOrderCents: Cents,
    maxPages: z.int().min(1),
    maxCopies: z.int().min(1),
    prices: z.array(PrinterPrice),
    createdAt: IsoDateTime,
    updatedAt: IsoDateTime,
  })
  .meta({ id: 'PrinterResponse' });
export const PrinterListResponse = z.array(PrinterResponse).meta({ id: 'PrinterListResponse' });

const PrinterFields = {
  locationId: z.uuid(),
  agentId: z.uuid().nullable().describe('null: no connector (the printer cannot take orders until it has one).'),
  name: Name,
  vendor: PrinterVendor,
  model: z.string().trim().min(1).max(100).nullable(),
  ippUri: z
    .string()
    .max(255)
    .regex(/^ipps?:\/\/\S+$/, 'an ipp:// or ipps:// address, e.g. ipp://192.168.1.50:631/ipp/print')
    .refine(URL.canParse, 'must be a valid address')
    .nullable()
    .describe("Address inside the shop's LAN, as the connector uses it: the `uri` of a discovered printer, or typed by hand. null: not linked (D-131)."),
  deviceUuid: z
    .string()
    .regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/, 'a printer-uuid, e.g. 4509a320-00a0-008f-00b6-002507510eca')
    .nullable()
    .describe('The `deviceUuid` of a discovered printer, sent with its `uri` as ippUri. A new ippUri without it clears it (D-134).'),
  enabled: z.boolean().describe('false retires the printer: there is no DELETE (D-116).'),
  maxPages: bounded('maxPages'),
  maxCopies: bounded('maxCopies'),
};

/** A device uuid only makes sense with the address it was found at, in the same body (D-134). */
const deviceNeedsAddress = (body: { ippUri?: string | null | undefined; deviceUuid?: string | null | undefined }) =>
  body.deviceUuid === undefined || body.deviceUuid === null || (body.ippUri !== undefined && body.ippUri !== null);
const DEVICE_NEEDS_ADDRESS = { message: 'send deviceUuid together with the ippUri it was found at', path: ['deviceUuid'] };

export const PrinterCreateBody = z
  .strictObject({
    ...PrinterFields,
    agentId: PrinterFields.agentId.default(null),
    model: PrinterFields.model.default(null),
    ippUri: PrinterFields.ippUri.default(null),
    deviceUuid: PrinterFields.deviceUuid.default(null),
    enabled: PrinterFields.enabled.default(true),
    maxPages: PrinterFields.maxPages.default(DEFAULT_PRINT_LIMITS.maxPages),
    maxCopies: PrinterFields.maxCopies.default(DEFAULT_PRINT_LIMITS.maxCopies),
  })
  .refine(deviceNeedsAddress, DEVICE_NEEDS_ADDRESS)
  .meta({
    id: 'PrinterCreateBody',
    description:
      'Without agentId and ippUri the printer exists but is not linked, and takes no orders until it is (D-131). It starts OFFLINE until its connector reports it (D-117).',
  });

export const PrinterPatchBody = z
  .strictObject(PrinterFields)
  .partial()
  .refine(notEmpty, NOTHING_TO_CHANGE)
  .refine(deviceNeedsAddress, DEVICE_NEEDS_ADDRESS)
  .meta({
    id: 'PrinterPatchBody',
    description: 'Link a discovered printer: { agentId, ippUri: uri, deviceUuid }. Unlink: { ippUri: null }, which clears deviceUuid too (D-134).',
  });

export const PriceListBody = z
  .strictObject({
    minimumOrderCents: bounded('minimumOrderCents'),
    prices: z
      .array(PrinterPrice)
      .min(1, 'at least one paper size and color; to stop taking orders, disable the printer')
      .refine((list) => new Set(list.map((p) => `${p.paperSize}/${p.colorMode}`)).size === list.length, 'each paper size and color only once'),
  })
  .meta({ id: 'PriceListBody', description: 'Replaces the whole list and the minimum order (D-120). Quoted orders keep their price.' });

// ---------- QR (D-119) ----------

export const PrinterQrResponse = z
  .strictObject({
    printerId: Uuid,
    qrVersion: z.int().min(1),
    token: z.string(),
    url: z.url().describe('What goes inside the QR image, which the admin draws: <checkout>/q/<token>.'),
  })
  .meta({ id: 'PrinterQrResponse' });

// ---------- test page (D-149) ----------

export const TestPageBody = z
  .strictObject({ paperSize: PaperSize, colorMode: ColorMode })
  .meta({ id: 'TestPageBody', description: 'A paper size and color the printer has a price for: what a customer could order.' });

export const TestPageResponse = z
  .strictObject({
    orderId: Uuid.describe('The test order. Follow the print with GET …/orders/:orderId.'),
    shortCode: z.string().length(6).describe('Printed on the page, to match the paper with the order.'),
  })
  .meta({ id: 'TestPageResponse', description: 'The test page is on its way to the connector (D-149).' });

// ---------- connectors (D-118) ----------

export const AgentResponse = z
  .strictObject({
    id: Uuid,
    name: z.string(),
    location: Ref,
    status: AgentStatus,
    pairingExpiresAt: IsoDateTime.nullable(),
    agentVersion: z.string().nullable(),
    lastSeenAt: IsoDateTime.nullable(),
    online: z
      .boolean()
      .describe('Seen in the last three heartbeats and not revoked: it can search for printers now (D-132). The same rule that sets its printers OFFLINE.'),
    revokedAt: IsoDateTime.nullable(),
    printers: z.array(Ref),
    createdAt: IsoDateTime,
  })
  .meta({ id: 'AgentResponse' });
export const AgentListResponse = z.array(AgentResponse).meta({ id: 'AgentListResponse' });

export const AgentCreateBody = z.strictObject({ locationId: z.uuid(), name: Name }).meta({ id: 'AgentCreateBody' });

export const PairingCodeResponse = z
  .strictObject({
    agentId: Uuid,
    pairingCode: z.string().length(8).describe('Shown ONCE: only its hash is stored (D-091). Valid for 15 minutes.'),
    expiresAt: IsoDateTime,
  })
  .meta({ id: 'PairingCodeResponse' });

export const RevokeAgentResponse = z
  .strictObject({
    agentId: Uuid,
    revokedAt: IsoDateTime,
    detachedPrinters: z.int().min(0).describe('Printers left without a connector, OFFLINE until the owner attaches another.'),
    unfinishedJobs: z.int().min(0).describe('Jobs it had not finished: their orders are now NEEDS_ATTENTION.'),
  })
  .meta({ id: 'RevokeAgentResponse' });

// ---------- printer discovery (D-129 to D-134) ----------

export const DiscoveryStatus = z
  .enum(['PENDING', 'DONE', 'EXPIRED'])
  .meta({ id: 'DiscoveryStatus', description: 'PENDING: ask again in 2 s. DONE: the connector answered. EXPIRED: no answer within 60 s.' });

export const DiscoveredPrinterState = z
  .enum(['IDLE', 'PROCESSING', 'STOPPED', 'UNKNOWN'])
  .meta({ id: 'DiscoveredPrinterState', description: 'IPP printer-state as the printer reported it during the search.' });

/** Typed by the shop for a LAN where mDNS is blocked: an IP address, a host name (optionally :port) or an ipp(s):// URI. */
const ProbeTarget = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .regex(
    /^(?:ipps?:\/\/\S+|(?:\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?)(?::\d{1,5})?)$/,
    'an IP address, a host name or an ipp:// address, e.g. 192.168.1.80',
  )
  .refine((value) => !/^ipps?:/.test(value) || URL.canParse(value), 'must be a valid address');

export const PrinterDiscoveryBody = z
  .strictObject({
    probe: z
      .array(ProbeTarget)
      .max(10)
      .default([])
      .describe('Addresses to check besides what the connector finds by itself over mDNS. Optional; at most 10.'),
  })
  .meta({ id: 'PrinterDiscoveryBody' });

export const DiscoveredPrinterResponse = z
  .strictObject({
    uri: z.string().describe('Send it as ippUri to link this device (PATCH …/printers/:id).'),
    deviceUuid: z.string().nullable().describe('Send it with uri as deviceUuid. Null: the device reports none; link it by uri alone.'),
    name: z.string().describe('Reported by the device: untrusted text, show it as plain text.'),
    makeAndModel: z.string().nullable(),
    host: z.string(),
    state: DiscoveredPrinterState,
    acceptsPdf: z.boolean().nullable().describe('false: the device does not take PDF, so it cannot print Self Print orders. Null: unknown.'),
    color: z.boolean().nullable(),
    duplex: z.boolean().nullable(),
    linkedPrinter: Ref.nullable().describe(
      'The printer of this shop already linked to this device: by deviceUuid, or else by uri on the same connector. Null: free to link.',
    ),
  })
  .meta({ id: 'DiscoveredPrinter', description: 'A printer the connector found on its LAN (PROTOCOL.md §8).' });

export const PrinterDiscoveryResponse = z
  .strictObject({
    discoveryId: Uuid,
    agentId: Uuid,
    status: DiscoveryStatus,
    probe: z.array(z.string()).describe('The addresses typed for this search.'),
    requestedAt: IsoDateTime,
    deliveredAt: IsoDateTime.nullable().describe('When the request left for the connector. Null: not delivered yet.'),
    discoveredAt: IsoDateTime.nullable(),
    expiresAt: IsoDateTime.describe('A PENDING search becomes EXPIRED at this time.'),
    printers: z.array(DiscoveredPrinterResponse).describe('Empty until DONE.'),
    unreachable: z.array(z.string()).describe('Typed addresses that did not answer as a printer.'),
  })
  .meta({ id: 'PrinterDiscoveryResponse', description: "A connector's last printer search. Only the last one is kept (D-131)." });

// ---------- types: responses as they arrive, bodies as they are sent (a field with a default is optional) ----------

export type AdminRole = z.output<typeof AdminRole>;
export type AgentStatus = z.output<typeof AgentStatus>;
export type ResolutionAction = z.output<typeof ResolutionAction>;
export type AdminMeResponse = z.output<typeof AdminMeResponse>;
export type AttentionResponse = z.output<typeof AttentionResponse>;
export type AdminOrderResponse = z.output<typeof AdminOrderResponse>;
export type ResolutionBody = z.input<typeof ResolutionBody>;
export type ResolutionResponse = z.output<typeof ResolutionResponse>;
export type ShopResponse = z.output<typeof ShopResponse>;
export type ShopPatchBody = z.input<typeof ShopPatchBody>;
export type LocationResponse = z.output<typeof LocationResponse>;
export type LocationCreateBody = z.input<typeof LocationCreateBody>;
export type LocationPatchBody = z.input<typeof LocationPatchBody>;
export type PrinterResponse = z.output<typeof PrinterResponse>;
export type PrinterCreateBody = z.input<typeof PrinterCreateBody>;
export type PrinterPatchBody = z.input<typeof PrinterPatchBody>;
export type PriceListBody = z.input<typeof PriceListBody>;
export type PrinterQrResponse = z.output<typeof PrinterQrResponse>;
export type TestPageBody = z.input<typeof TestPageBody>;
export type TestPageResponse = z.output<typeof TestPageResponse>;
export type AgentResponse = z.output<typeof AgentResponse>;
export type AgentCreateBody = z.input<typeof AgentCreateBody>;
export type PairingCodeResponse = z.output<typeof PairingCodeResponse>;
export type RevokeAgentResponse = z.output<typeof RevokeAgentResponse>;
export type DiscoveryStatus = z.output<typeof DiscoveryStatus>;
export type PrinterDiscoveryBody = z.input<typeof PrinterDiscoveryBody>;
export type DiscoveredPrinterResponse = z.output<typeof DiscoveredPrinterResponse>;
export type PrinterDiscoveryResponse = z.output<typeof PrinterDiscoveryResponse>;
