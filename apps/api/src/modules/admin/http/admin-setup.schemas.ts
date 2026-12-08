import { COLOR_MODES, DEFAULT_PRINT_LIMITS, PAPER_SIZES, SHOP_SETTING_BOUNDS } from '@selfprint/domain';
import { z } from 'zod';

/**
 * Request bodies of the shop setup (block 6b), validated with Zod (D-067). Strict objects: an unknown field is a
 * 400, so a typo never passes silently. Bounds of prices and limits come from @selfprint/domain (D-120).
 */

const Name = z.string().trim().min(1).max(100);

/** A PATCH must change something. */
const notEmpty = (value: object) => Object.keys(value).length > 0;
const NOTHING_TO_CHANGE = { message: 'send at least one field to change' };

/**
 * Drops keys whose value is undefined. JSON has no undefined, so it only matters to TypeScript: the result has
 * `field?: T` instead of `field?: T | undefined` (exactOptionalPropertyTypes), as the repository expects.
 */
function compact<T extends object>(value: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as { [K in keyof T]?: Exclude<T[K], undefined> };
}

const bounded = (setting: keyof typeof SHOP_SETTING_BOUNDS) =>
  z.int().min(SHOP_SETTING_BOUNDS[setting].min).max(SHOP_SETTING_BOUNDS[setting].max);

// ---------- shop and locations (D-116) ----------

export const ShopPatchBody = z
  .strictObject({ name: Name.optional(), notificationEmail: z.email().max(254).optional() })
  .refine(notEmpty, NOTHING_TO_CHANGE)
  .transform(compact);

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

export const LocationCreateBody = z.strictObject({ ...LocationFields, timezone: LocationFields.timezone.default('America/New_York') });

export const LocationPatchBody = z.strictObject(LocationFields).partial().refine(notEmpty, NOTHING_TO_CHANGE).transform(compact);

// ---------- printers (D-117) ----------

const PrinterFields = {
  locationId: z.uuid(),
  /** null: no connector (the printer cannot take orders until it has one). */
  agentId: z.uuid().nullable(),
  name: Name,
  vendor: z.enum(['KYOCERA', 'KONICA_MINOLTA', 'OTHER']),
  model: z.string().trim().min(1).max(100).nullable(),
  /** Address inside the shop's LAN, as the connector uses it (PROTOCOL.md, PrinterConfig). */
  ippUri: z
    .string()
    .max(500)
    .regex(/^ipps?:\/\/\S+$/, 'an ipp:// or ipps:// address, e.g. ipp://192.168.1.50:631/ipp/print')
    .refine(URL.canParse, 'must be a valid address'),
  enabled: z.boolean(),
  maxPages: bounded('maxPages'),
  maxCopies: bounded('maxCopies'),
};

export const PrinterCreateBody = z.strictObject({
  ...PrinterFields,
  agentId: PrinterFields.agentId.default(null),
  model: PrinterFields.model.default(null),
  enabled: PrinterFields.enabled.default(true),
  maxPages: PrinterFields.maxPages.default(DEFAULT_PRINT_LIMITS.maxPages),
  maxCopies: PrinterFields.maxCopies.default(DEFAULT_PRINT_LIMITS.maxCopies),
});

export const PrinterPatchBody = z.strictObject(PrinterFields).partial().refine(notEmpty, NOTHING_TO_CHANGE).transform(compact);

// ---------- prices (D-120) ----------

export const PriceListBody = z.strictObject({
  minimumOrderCents: bounded('minimumOrderCents'),
  prices: z
    .array(
      z.strictObject({
        paperSize: z.enum(PAPER_SIZES),
        colorMode: z.enum(COLOR_MODES),
        perImpressionCents: bounded('perImpressionCents'),
      }),
    )
    .min(1, 'at least one paper size and color; to stop taking orders, disable the printer')
    .refine((list) => new Set(list.map((p) => `${p.paperSize}/${p.colorMode}`)).size === list.length, 'each paper size and color only once'),
});

// ---------- connectors (D-118) ----------

export const AgentCreateBody = z.strictObject({ locationId: z.uuid(), name: Name });
