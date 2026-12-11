import type { DiscoveredPrinterResponse, PrinterCreateBody, PrinterResponse } from '@selfprint/api-contract';
import { COLOR_MODES, PAPER_SIZES, type ColorMode, type PaperSize } from '@selfprint/domain';
import type { ApiErrorCode } from '@/lib/api/client';
import { commonErrorMessage, ERROR_TEXT, type ErrorText } from '@/lib/api/error-messages';
import { formatCents } from '@/lib/format';
import type { Glyph } from '@/lib/glyph';
import { printerReasonReports, printerSays, type PrinterReport } from '@/lib/ipp-reasons';
import { VENDOR_LABEL } from '@/lib/labels';
import type { Tone } from '@/lib/tone';

/**
 * Whether the checkout takes orders on this printer right now: linked to a device, enabled and ONLINE. The API
 * computes the same in `acceptingOrders` (D-131); the admin shows it so the shop knows why a QR says "unavailable".
 */
export function takesOrders(printer: Pick<PrinterResponse, 'linked' | 'enabled' | 'status'>): boolean {
  return printer.linked && printer.enabled && printer.status === 'ONLINE';
}

type Readable = Pick<PrinterResponse, 'linked' | 'enabled' | 'status' | 'statusReasons' | 'prices'>;

/**
 * Ready for customers, the one rule of the whole panel: taking orders (on, linked, online) and with at least one
 * price. Without a price the checkout has nothing to quote, so a printer that "takes orders" still can't sell.
 */
export function readyForCustomers(printer: Pick<PrinterResponse, 'linked' | 'enabled' | 'status' | 'prices'>): boolean {
  return takesOrders(printer) && printer.prices.length > 0;
}

/** The filters of the printers page: ready, needs a look (something to fix), and off (turned off on purpose). */
export type PrinterGroup = 'ready' | 'look' | 'off';

export interface PrinterReadiness {
  readonly group: PrinterGroup;
  readonly tone: Tone;
  /** What the state means, in one picture (D-157). */
  readonly glyph: Glyph;
  readonly label: string;
  readonly detail: string;
  /** The detail is a warning from the printer itself (paper low, toner low): shown in amber. */
  readonly detailIsWarning: boolean;
  /** The detail is the status reasons in one line: where they are listed one per line (printerReports), it is left out. */
  readonly detailFromReasons: boolean;
  /** What fixes it from the panel, if one thing does. */
  readonly fix: 'prices' | 'link' | null;
  /** Short words for a sentence about it: "Lobby is off", "Back office needs prices". */
  readonly phrase: string;
}

/**
 * A printer's state as the shop reads it, the first thing to fix first: off, not linked, failing, offline, without
 * prices, or ready. The API decides for real (D-131); this only says it in the shop's words.
 */
export function printerReadiness(printer: Readable): PrinterReadiness {
  const reasons = statusReasonsText(printer.statusReasons);
  if (!printer.enabled) {
    return { group: 'off', tone: 'idle', glyph: 'off', label: 'Off', detail: "Customers can't order from it.", detailIsWarning: false, detailFromReasons: false, fix: null, phrase: 'is off' };
  }
  if (!printer.linked) {
    return {
      group: 'look',
      tone: 'warn',
      glyph: 'not-linked',
      label: 'Not linked',
      detail: "Link it to a printer on your shop's network.",
      detailIsWarning: false,
      detailFromReasons: false,
      fix: 'link',
      phrase: "isn't linked",
    };
  }
  if (printer.status === 'ERROR') {
    return {
      group: 'look',
      tone: 'bad',
      glyph: 'problem',
      label: 'Has a problem',
      detail: reasons ?? 'The printer reports a problem.',
      detailIsWarning: false,
      detailFromReasons: reasons !== undefined,
      fix: null,
      phrase: 'has a problem',
    };
  }
  if (printer.status !== 'ONLINE') {
    return {
      group: 'look',
      tone: 'warn',
      glyph: 'offline',
      label: 'Offline',
      // Without reasons it can be the printer or the PC: the API adds agent-silent only to printers that were not
      // offline already (D-092), and a printer linked a moment ago has no report yet (D-134).
      detail: reasons ?? "Its connector can't reach it. Check that the shop's PC and the printer are on, on the same network.",
      detailIsWarning: false,
      detailFromReasons: reasons !== undefined,
      fix: null,
      phrase: 'is offline',
    };
  }
  if (printer.prices.length === 0) {
    return {
      group: 'look',
      tone: 'warn',
      glyph: 'needs-prices',
      label: 'Needs prices',
      detail: "Customers can't order until it has prices.",
      detailIsWarning: false,
      detailFromReasons: false,
      fix: 'prices',
      phrase: 'needs prices',
    };
  }
  return {
    group: 'ready',
    tone: 'ok',
    glyph: 'ready',
    label: 'Ready',
    detail: reasons ?? 'Taking orders',
    detailIsWarning: reasons !== undefined,
    detailFromReasons: reasons !== undefined,
    fix: null,
    phrase: 'is ready',
  };
}

/**
 * One line about the printers that aren't ready, for the overview: the first two by name and why, then how many
 * more. "Back office needs prices. Lobby is off."
 */
export function notReadyNote(printers: readonly (Readable & Pick<PrinterResponse, 'name'>)[]): string {
  if (printers.length === 0) return 'No printers yet.';
  const notReady = printers.filter((printer) => !readyForCustomers(printer));
  if (notReady.length === 0) return printers.length === 1 ? 'It is taking orders.' : 'All of them are taking orders.';
  const named = notReady.slice(0, 2).map((printer) => `${printer.name} ${printerReadiness(printer).phrase}.`);
  const more = notReady.length - named.length;
  if (more > 0) named.push(`${more} more ${more === 1 ? 'needs' : 'need'} a look.`);
  return named.join(' ');
}

const GROUP_ORDER: Record<PrinterGroup, number> = { look: 0, ready: 1, off: 2 };

/** Printers with something to fix first, then the ready ones, then the ones turned off; otherwise as listed. */
export function printersByAttention<P extends Readable>(printers: readonly P[]): P[] {
  return printers
    .map((printer, i) => ({ printer, i, rank: GROUP_ORDER[printerReadiness(printer).group] }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map(({ printer }) => printer);
}

/** The tabs of the printers page: every printer, or one group. */
export type PrinterFilter = 'all' | PrinterGroup;

/** Whether a printer shows under a tab and a search; the search looks in its name and model. */
export function matchesPrinterFilter(printer: Readable & Pick<PrinterResponse, 'name' | 'model'>, filter: PrinterFilter, search: string): boolean {
  if (filter !== 'all' && printerReadiness(printer).group !== filter) return false;
  const words = search.trim().toLowerCase();
  return words === '' || `${printer.name} ${printer.model ?? ''}`.toLowerCase().includes(words);
}

/** How many printers each tab has. */
export function printerFilterCounts(printers: readonly Readable[]): Record<PrinterFilter, number> {
  const counts: Record<PrinterFilter, number> = { all: printers.length, ready: 0, look: 0, off: 0 };
  for (const printer of printers) counts[printerReadiness(printer).group] += 1;
  return counts;
}

/**
 * The toast after turning a printer on: whether it takes orders now, or the first thing it still needs. Prices
 * get a button in the toast, since they are set from the panel.
 */
export function poweredOnText(printer: Readable & Pick<PrinterResponse, 'name'>): { text: string; fix: 'prices' | null } {
  const readiness = printerReadiness(printer);
  if (readiness.group === 'ready') return { text: `${printer.name} is on and taking orders.`, fix: null };
  if (readiness.fix === 'prices') return { text: `${printer.name} is on, but customers can't order until it has prices.`, fix: 'prices' };
  return { text: `${printer.name} is on. ${readiness.detail}`, fix: null };
}

/** The lowest price per side of one color, and whether other paper sizes cost more (then it reads "from $0.15"). */
export interface PriceFrom {
  readonly cents: number;
  readonly from: boolean;
}

/** A one-line price summary per color, for lists: black and white, and color. Null when that color isn't offered. */
export function priceSummary(prices: PrinterResponse['prices']): Record<ColorMode, PriceFrom | null> {
  const summary = (mode: ColorMode): PriceFrom | null => {
    const cents = prices.filter((price) => price.colorMode === mode).map((price) => price.perImpressionCents);
    if (cents.length === 0) return null;
    const lowest = Math.min(...cents);
    return { cents: lowest, from: cents.some((value) => value !== lowest) };
  };
  return { BW: summary('BW'), COLOR: summary('COLOR') };
}

/** The price of each paper size and color, for the paper drawings of the printer page. Null: not offered. */
export function priceOf(prices: PrinterResponse['prices'], paperSize: PaperSize, colorMode: ColorMode): number | null {
  return prices.find((price) => price.paperSize === paperSize && price.colorMode === colorMode)?.perImpressionCents ?? null;
}

/** The line under "Prices": per printed side and the minimum order, or that customers can't order yet. */
export function pricesNote(printer: Pick<PrinterResponse, 'prices' | 'minimumOrderCents'>): string {
  if (printer.prices.length === 0) return "No prices yet: customers can't order from it until it has them.";
  const minimum = printer.minimumOrderCents > 0 ? `Minimum order ${formatCents(printer.minimumOrderCents)}.` : 'No minimum order.';
  return `Per printed side. ${minimum}`;
}

/** The brand of a found device, from what it calls itself ("KYOCERA ECOSYS M5526cdw"). Any other brand is OTHER. */
export function vendorFromDevice(makeAndModel: string | null): PrinterCreateBody['vendor'] {
  const text = (makeAndModel ?? '').toUpperCase();
  if (text.includes('KYOCERA')) return 'KYOCERA';
  if (text.includes('KONICA') || text.includes('MINOLTA') || text.includes('BIZHUB')) return 'KONICA_MINOLTA';
  return 'OTHER';
}

/** The contract's limit for names and models (Name in the contract: 1 to 100 characters, trimmed). */
export const NAME_MAX = 100;
const clip = (text: string) => text.trim().slice(0, NAME_MAX).trim();

/**
 * Brand and model in one line: "Kyocera TASKalfa 2554ci". A model that already names its brand (as found devices
 * do: "KYOCERA ECOSYS M5526cdw") shows alone, and so does any model of another brand.
 */
export function printerModelText(printer: Pick<PrinterResponse, 'vendor' | 'model'>): string {
  const model = printer.model?.trim() ?? '';
  if (printer.vendor === 'OTHER') return model;
  const brand = VENDOR_LABEL[printer.vendor];
  if (model === '') return brand;
  return model.toLowerCase().startsWith(brand.toLowerCase()) ? model : `${brand} ${model}`;
}

/** The name a found device starts with in the "Add printer" form: its own name, else its model. Untrusted LAN text. */
export function suggestedPrinterName(device: Pick<DiscoveredPrinterResponse, 'name' | 'makeAndModel'>): string {
  return clip(device.name) || clip(device.makeAndModel ?? '') || 'Printer';
}

/**
 * A printer created from a found device, already linked to it (D-134): one POST with the connector, the device's
 * address and uuid. The API checks that the connector is in that location (AGENT_IN_OTHER_LOCATION) and that no
 * other printer has the device (DEVICE_ALREADY_LINKED).
 */
export function printerFromDevice(
  device: Pick<DiscoveredPrinterResponse, 'uri' | 'deviceUuid' | 'makeAndModel'>,
  place: { name: string; locationId: string; agentId: string },
): Pick<PrinterCreateBody, 'name' | 'vendor' | 'model' | 'locationId' | 'agentId' | 'ippUri' | 'deviceUuid'> {
  const model = clip(device.makeAndModel ?? '');
  return {
    name: place.name.trim(),
    vendor: vendorFromDevice(device.makeAndModel),
    model: model === '' ? null : model,
    locationId: place.locationId,
    agentId: place.agentId,
    ippUri: device.uri,
    deviceUuid: device.deviceUuid,
  };
}

/** What a printer is added with when no device was found for it: its name, brand and model, as typed. */
export interface TypedPrinter {
  readonly name: string;
  readonly vendor: PrinterCreateBody['vendor'];
  readonly model: string;
  readonly locationId: string;
}

/**
 * A printer from what was typed (D-153). With `address`, linked to a typed address through the location's
 * connector, without a device check: the connector prints to it as typed (D-130). Without it, not linked (D-131).
 */
export function typedPrinter(
  fields: TypedPrinter,
  address: { readonly agentId: string; readonly uri: string } | null,
): Pick<PrinterCreateBody, 'name' | 'vendor' | 'model' | 'locationId'> & Partial<Pick<PrinterCreateBody, 'agentId' | 'ippUri' | 'deviceUuid'>> {
  const model = clip(fields.model);
  return {
    name: fields.name.trim(),
    vendor: fields.vendor,
    model: model === '' ? null : model,
    locationId: fields.locationId,
    ...(address ? { agentId: address.agentId, ippUri: address.uri, deviceUuid: null } : {}),
  };
}

/** What to do next after adding a printer (D-153): link it to the real printer, give it prices, then print a test page. */
export function nextSetupStep(printer: Pick<PrinterResponse, 'linked' | 'prices'>): 'link' | 'prices' | 'test' {
  if (!printer.linked) return 'link';
  if (printer.prices.length === 0) return 'prices';
  return 'test';
}

/** How long a printer just linked may show Offline before it is news: its connector reports it within a minute or so (D-134). */
export const FIRST_REPORT_MS = 3 * 60_000;

/** Linked moments ago and not reported yet: "Offline" here means "wait", not "check the PC". */
export function waitingForFirstReport(printer: Pick<PrinterResponse, 'linked' | 'status' | 'statusChangedAt' | 'createdAt'>, now: number): boolean {
  if (!printer.linked || printer.status !== 'OFFLINE') return false;
  return now - Date.parse(printer.statusChangedAt ?? printer.createdAt) < FIRST_REPORT_MS;
}

type ApiReason = Pick<PrinterReport, 'text' | 'glyph' | 'tone'>;

/**
 * Reasons the API sets itself, not the printer, in plain words, with their glyph and tone (D-157). Null: nothing to
 * add, the page already says it. not-linked (D-131), link-changed (D-134), agent-silent (D-092) and agent-revoked
 * (D-118).
 */
const API_STATUS_REASON: Readonly<Record<string, ApiReason | null>> = {
  'not-linked': null,
  'link-changed': { text: 'Its device just changed: it shows Offline until its connector reports it, in a minute or so.', glyph: 'waiting', tone: 'idle' },
  'agent-silent': { text: "Its connector stopped reporting: the shop's PC may be off or without internet.", glyph: 'offline', tone: 'warn' },
  'agent-revoked': { text: 'Its connector was revoked: link it again from another connector.', glyph: 'revoked', tone: 'warn' },
};

/**
 * A printer's status reasons, split: the API's own, in its words, and the printer's IPP printer-state-reasons
 * (media-empty, toner-low…), which lib/ipp-reasons.ts says in plain words. "none" is IPP for no reason at all.
 */
function splitReasons(reasons: readonly string[]): { api: ApiReason[]; reported: string[] } {
  const api: ApiReason[] = [];
  const reported: string[] = [];
  for (const reason of reasons) {
    if (reason === 'none') continue;
    if (Object.hasOwn(API_STATUS_REASON, reason)) {
      const entry = API_STATUS_REASON[reason];
      if (entry) api.push(entry);
    } else {
      reported.push(reason);
    }
  }
  return { api, reported };
}

/** The status reasons in one or two sentences, under the printer's state where there is room for a line only. */
export function statusReasonsText(reasons: readonly string[]): string | undefined {
  const { api, reported } = splitReasons(reasons);
  const texts = api.map((reason) => reason.text);
  if (reported.length > 0) texts.push(printerSays(reported));
  return texts.length > 0 ? texts.join(' ') : undefined;
}

/**
 * The same reasons, one line each, where there is room for a list (D-157): the API's own first, since they explain the
 * state, then what the printer says, the most urgent first.
 */
export function printerReports(reasons: readonly string[]): PrinterReport[] {
  const { api, reported } = splitReasons(reasons);
  return [...api.map((reason): PrinterReport => ({ ...reason, codes: [], moreCodes: 0 })), ...printerReasonReports(reported)];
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

/** A paper size and color a test page can be printed in: one the printer has a price for. */
export interface TestPageChoice {
  readonly paperSize: PaperSize;
  readonly colorMode: ColorMode;
}

/** The priced paper sizes and colors, in the order of the price list: Letter first, black and white first. */
export function testPageChoices(printer: Pick<PrinterResponse, 'prices'>): TestPageChoice[] {
  return PAPER_SIZES.flatMap((paperSize) =>
    COLOR_MODES.filter((colorMode) => printer.prices.some((p) => p.paperSize === paperSize && p.colorMode === colorMode)).map(
      (colorMode) => ({ paperSize, colorMode }),
    ),
  );
}

/**
 * Why the test page can't be printed now, or null. It is printed like a customer order, so it needs the same: the
 * printer enabled, linked, online without errors, and a price. The API still decides; this says what to fix first.
 */
export function testPageBlocker(printer: Pick<PrinterResponse, 'linked' | 'enabled' | 'status' | 'statusReasons' | 'prices'>): string | null {
  if (!printer.enabled) return 'The printer is off. Turn it on first.';
  if (!printer.linked) return 'Link it to the real printer on your network first.';
  // What the printer or the API reports says what to fix (D-155): out of paper, a door open, the PC off.
  const reasons = statusReasonsText(printer.statusReasons);
  if (printer.status === 'ERROR') return `${reasons ?? 'The printer reports a problem.'} Fix it and try again.`;
  if (printer.status !== 'ONLINE') {
    return reasons ? `The printer is offline. ${reasons}` : "The printer is offline. Check that it's on, and that the shop's PC with the connector is on.";
  }
  if (printer.prices.length === 0) return 'Add a price first: the test page is printed like a customer order.';
  return null;
}

/**
 * What a printer that can print still reports (toner low, paper low), listed before a test page (D-155, D-157): it
 * may explain a pale page or one that never comes out. Empty when there is nothing, or when something blocks the test.
 */
export function testPageReports(printer: Pick<PrinterResponse, 'linked' | 'enabled' | 'status' | 'statusReasons' | 'prices'>): PrinterReport[] {
  if (testPageBlocker(printer) !== null) return [];
  return printerReports(printer.statusReasons);
}

/** What the test page says when the API refuses a step: the refusals a shop can fix in plain words, any other as is. */
export function testPageFailureText(code: string): string {
  switch (code) {
    case 'PRICE_NOT_CONFIGURED':
      return 'This printer has no price for that paper and color. Add one first.';
    case 'PRINTER_NOT_ACCEPTING_ORDERS':
    case 'PRINTER_UNAVAILABLE':
      return 'The printer stopped taking orders: it went offline, or was disabled or unlinked. Check it and try again.';
    default:
      return `Failed: ${code}`;
  }
}
