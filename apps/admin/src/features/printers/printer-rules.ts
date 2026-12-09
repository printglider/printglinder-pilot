import type { PrinterResponse } from '@selfprint/api-contract';
import type { ApiErrorCode } from '@/lib/api/client';
import { commonErrorMessage, ERROR_TEXT, type ErrorText } from '@/lib/api/error-messages';

/**
 * Whether the checkout takes orders on this printer right now: linked to a device, enabled and ONLINE. The API
 * computes the same in `acceptingOrders` (D-131); the admin shows it so the shop knows why a QR says "unavailable".
 */
export function takesOrders(printer: Pick<PrinterResponse, 'linked' | 'enabled' | 'status'>): boolean {
  return printer.linked && printer.enabled && printer.status === 'ONLINE';
}

/**
 * The orders badge, shown beside the status badge: why a printer doesn't take orders, the first thing to fix first.
 * An OFFLINE or ERROR printer only says it doesn't take them: the status badge beside it already says why.
 * Null when it takes orders.
 */
export function notTakingOrdersReason(printer: Pick<PrinterResponse, 'linked' | 'enabled' | 'status'>): string | null {
  if (!printer.enabled) return 'Disabled';
  if (!printer.linked) return 'Not linked to a device';
  if (printer.status !== 'ONLINE') return 'Not taking orders';
  return null;
}

/**
 * Reasons the API sets itself, not the printer, in plain words. Null: nothing to add, the page already says it.
 * not-linked (D-131), link-changed (D-134), agent-silent (D-092) and agent-revoked (D-118).
 */
const API_STATUS_REASON_TEXT: Readonly<Record<string, string | null>> = {
  'not-linked': null,
  'link-changed': 'Its device just changed: it shows Offline until its connector reports it, in a minute or so.',
  'agent-silent': "Its connector stopped reporting: the shop's PC may be off or without internet.",
  'agent-revoked': 'Its connector was revoked: link it again from another connector.',
};

/**
 * The status reasons under the printer's name. The API's own reasons in plain words; the rest are the printer's raw
 * IPP printer-state-reasons (media-empty, toner-low…), shown as they come. "none" is IPP for no reason at all.
 */
export function statusReasonsText(reasons: readonly string[]): string | undefined {
  const texts: string[] = [];
  const reported: string[] = [];
  for (const reason of reasons) {
    if (reason === 'none') continue;
    if (Object.hasOwn(API_STATUS_REASON_TEXT, reason)) {
      const text = API_STATUS_REASON_TEXT[reason];
      if (text) texts.push(text);
    } else {
      reported.push(reason);
    }
  }
  if (reported.length > 0) texts.push(`Reported by the printer: ${reported.join(', ')}.`);
  return texts.length > 0 ? texts.join(' ') : undefined;
}

/**
 * POST and PATCH …/printers (D-117, D-134). A 422 names something chosen in the body; a 404, the printer of the
 * path. Both creating and changing share the codes of the body.
 */
export function savePrinterError(code: ApiErrorCode<'createPrinter'> | ApiErrorCode<'updatePrinter'>): ErrorText {
  switch (code) {
    case 'PRINTER_NOT_FOUND':
      return ERROR_TEXT.printerNotFound;
    case 'PRINTER_HAS_OPEN_JOBS':
      return ERROR_TEXT.printerHasOpenJobs;
    case 'DEVICE_ALREADY_LINKED':
      return ERROR_TEXT.deviceAlreadyLinked;
    case 'LOCATION_NOT_FOUND':
      return ERROR_TEXT.chosenLocationNotFound;
    case 'AGENT_NOT_FOUND':
      return ERROR_TEXT.chosenAgentNotFound;
    case 'AGENT_REVOKED':
      return ERROR_TEXT.chosenAgentRevoked;
    case 'AGENT_IN_OTHER_LOCATION':
      return ERROR_TEXT.agentInOtherLocation;
    default:
      return commonErrorMessage(code);
  }
}

/** GET a printer, its QR, its prices: only the printer of the path can be missing. */
export function printerPathError(
  code: ApiErrorCode<'getPrinter'> | ApiErrorCode<'setPrinterPrices'> | ApiErrorCode<'getPrinterQr'> | ApiErrorCode<'reissuePrinterQr'>,
): ErrorText {
  switch (code) {
    case 'PRINTER_NOT_FOUND':
    case 'VALIDATION_FAILED': // a malformed id in the address bar
      return ERROR_TEXT.printerNotFound;
    case 'QR_VERSION_EXHAUSTED':
      return ERROR_TEXT.qrVersionExhausted;
    default:
      return commonErrorMessage(code);
  }
}
