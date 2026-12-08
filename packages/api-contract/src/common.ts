import { COLOR_MODES, DOCUMENT_REJECT_REASONS, ORDER_STATUSES, PAPER_SIZES, PAYMENT_STATUSES } from '@selfprint/domain';
import { z } from 'zod';

/**
 * Pieces shared by the checkout and the admin contracts.
 *
 * Wire rules (D-121):
 * - every date is an ISO 8601 string in UTC (`2026-12-08T15:00:00.000Z`);
 * - money is integer cents (`…Cents`), never a float (D-007);
 * - every object is strict: a field the contract does not list is a contract violation (D-124).
 *
 * Schemas with an `id` become named components in openapi.json (D-125).
 */

export const IsoDateTime = z.iso.datetime().meta({ id: 'IsoDateTime', description: 'ISO 8601 date and time in UTC, e.g. 2026-12-08T15:00:00.000Z' });
export const Uuid = z.uuid().meta({ id: 'Uuid' });
export const Cents = z.int().min(0).meta({ id: 'Cents', description: 'Money in integer cents of a US dollar, never a float (D-007).' });

export const OrderStatus = z.enum(ORDER_STATUSES).meta({ id: 'OrderStatus', description: 'State of an order (packages/domain, D-009).' });
export const PaymentStatus = z.enum(PAYMENT_STATUSES).meta({ id: 'PaymentStatus' });
export const PaperSize = z.enum(PAPER_SIZES).meta({ id: 'PaperSize' });
export const ColorMode = z.enum(COLOR_MODES).meta({ id: 'ColorMode' });

/** Reported by the connector's heartbeat (D-092): OFFLINE or ERROR printers take no orders. */
export const PRINTER_STATUSES = ['ONLINE', 'OFFLINE', 'ERROR'] as const;
export const PrinterStatus = z.enum(PRINTER_STATUSES).meta({ id: 'PrinterStatus' });

/** Where the customer's file is (D-081, D-086): AWAITING_UPLOAD -> PROCESSING -> CLEAN | REJECTED. */
export const DOCUMENT_STAGES = ['AWAITING_UPLOAD', 'PROCESSING', 'CLEAN', 'REJECTED'] as const;
export const DocumentStage = z.enum(DOCUMENT_STAGES).meta({ id: 'DocumentStage' });

/** Why the doc-worker refused a file (DOCUMENT_REJECT_REASONS in @selfprint/domain, D-082). */
export const DocumentRejectReason = z.enum(DOCUMENT_REJECT_REASONS).meta({ id: 'DocumentRejectReason' });

/** What the customer chose. Also the body of PUT /orders/:id/options. */
export const PrintOptions = z
  .strictObject({
    paperSize: PaperSize,
    colorMode: ColorMode,
    duplex: z.boolean(),
    // The real upper bound is the printer's maxCopies, checked by the domain (422). This only rejects nonsense.
    copies: z.int().min(1).max(999),
  })
  .meta({ id: 'PrintOptions' });

export const Ref = z.strictObject({ id: Uuid, name: z.string() });

export type OrderStatus = z.output<typeof OrderStatus>;
export type PaymentStatus = z.output<typeof PaymentStatus>;
export type PrinterStatus = z.output<typeof PrinterStatus>;
export type DocumentStage = z.output<typeof DocumentStage>;
export type DocumentRejectReason = z.output<typeof DocumentRejectReason>;
export type PrintOptions = z.output<typeof PrintOptions>;
