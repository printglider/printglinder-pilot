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
    ippUri: z.string(),
    enabled: z.boolean(),
    status: PrinterStatus.describe('Reported by the connector (D-092), never set by the admin.'),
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
    .max(500)
    .regex(/^ipps?:\/\/\S+$/, 'an ipp:// or ipps:// address, e.g. ipp://192.168.1.50:631/ipp/print')
    .refine(URL.canParse, 'must be a valid address')
    .describe("Address inside the shop's LAN, as the connector uses it (PROTOCOL.md, PrinterConfig)."),
  enabled: z.boolean().describe('false retires the printer: there is no DELETE (D-116).'),
  maxPages: bounded('maxPages'),
  maxCopies: bounded('maxCopies'),
};

export const PrinterCreateBody = z
  .strictObject({
    ...PrinterFields,
    agentId: PrinterFields.agentId.default(null),
    model: PrinterFields.model.default(null),
    enabled: PrinterFields.enabled.default(true),
    maxPages: PrinterFields.maxPages.default(DEFAULT_PRINT_LIMITS.maxPages),
    maxCopies: PrinterFields.maxCopies.default(DEFAULT_PRINT_LIMITS.maxCopies),
  })
  .meta({ id: 'PrinterCreateBody', description: 'A new printer starts OFFLINE until its connector reports it (D-117).' });

export const PrinterPatchBody = z.strictObject(PrinterFields).partial().refine(notEmpty, NOTHING_TO_CHANGE).meta({ id: 'PrinterPatchBody' });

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
export type AgentResponse = z.output<typeof AgentResponse>;
export type AgentCreateBody = z.input<typeof AgentCreateBody>;
export type PairingCodeResponse = z.output<typeof PairingCodeResponse>;
export type RevokeAgentResponse = z.output<typeof RevokeAgentResponse>;
