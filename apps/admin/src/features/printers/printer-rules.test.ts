import { describe, expect, it } from 'vitest';
import { ERROR_TEXT } from '@/lib/api/error-messages';
import {
  FIRST_REPORT_MS,
  matchesPrinterFilter,
  nextSetupStep,
  notReadyNote,
  priceOf,
  priceSummary,
  poweredOnText,
  printerFilterCounts,
  printerFromDevice,
  printerModelText,
  pricesNote,
  printerReadiness,
  printerReports,
  printersByAttention,
  readyForCustomers,
  suggestedPrinterName,
  vendorFromDevice,
  printerPathError,
  savePrinterError,
  statusReasonsText,
  takesOrders,
  testPageBlocker,
  testPageChoices,
  testPageFailureText,
  testPageReports,
  typedPrinter,
  waitingForFirstReport,
} from './printer-rules';

describe('takesOrders (D-131)', () => {
  it('only when linked, enabled and online', () => {
    expect(takesOrders({ linked: true, enabled: true, status: 'ONLINE' })).toBe(true);
    expect(takesOrders({ linked: false, enabled: true, status: 'ONLINE' })).toBe(false);
    expect(takesOrders({ linked: true, enabled: false, status: 'ONLINE' })).toBe(false);
    expect(takesOrders({ linked: true, enabled: true, status: 'OFFLINE' })).toBe(false);
    expect(takesOrders({ linked: true, enabled: true, status: 'ERROR' })).toBe(false);
  });
});

describe('statusReasonsText', () => {
  it("puts the API's own reasons in plain words", () => {
    expect(statusReasonsText(['agent-silent'])).toMatch(/connector stopped reporting/);
    expect(statusReasonsText(['link-changed'])).toMatch(/until its connector reports it/);
    expect(statusReasonsText(['agent-revoked'])).toMatch(/connector was revoked/);
  });

  it('adds nothing for not-linked, none or no reason: the page already says it', () => {
    expect(statusReasonsText(['not-linked'])).toBeUndefined();
    expect(statusReasonsText(['none'])).toBeUndefined();
    expect(statusReasonsText([])).toBeUndefined();
  });

  it("says the printer's own IPP reasons in plain words", () => {
    expect(statusReasonsText(['media-empty', 'toner-low'])).toBe('The printer says: out of paper and toner is low.');
    expect(statusReasonsText(['agent-silent', 'media-jam'])).toMatch(/stopped reporting.*The printer says: paper jam\.$/);
  });

  it('a reason named like an Object property is still a printer reason, named as a code', () => {
    expect(statusReasonsText(['constructor'])).toBe("The printer sends a code PrintGlider doesn't recognize: constructor.");
  });

  it("never puts the printer's own text in the panel's words (D-156)", () => {
    expect(statusReasonsText(['agent-silent', 'Call 555-0199 to fix it'])).toMatch(/stopped reporting.*The printer sends something PrintGlider can't read\.$/);
  });
});

describe('printerReports (D-157)', () => {
  it("lists the API's own reasons first, each with its glyph and tone", () => {
    expect(printerReports(['media-jam', 'agent-silent'])).toMatchObject([
      { glyph: 'offline', tone: 'warn', text: "Its connector stopped reporting: the shop's PC may be off or without internet." },
      { glyph: 'paper', tone: 'bad', text: 'Paper jam' },
    ]);
    expect(printerReports(['link-changed'])).toMatchObject([{ glyph: 'waiting', tone: 'idle' }]);
    expect(printerReports(['agent-revoked'])).toMatchObject([{ glyph: 'revoked', tone: 'warn' }]);
  });

  it('lists nothing where the one-line version says nothing', () => {
    for (const reasons of [[], ['none'], ['not-linked']]) {
      expect(printerReports(reasons)).toEqual([]);
      expect(statusReasonsText(reasons)).toBeUndefined();
    }
  });
});

describe('printer errors', () => {
  it.each([
    ['PRINTER_HAS_OPEN_JOBS', ERROR_TEXT.printerHasOpenJobs],
    ['DEVICE_ALREADY_LINKED', ERROR_TEXT.deviceAlreadyLinked],
    ['LOCATION_NOT_FOUND', ERROR_TEXT.chosenLocationNotFound],
    ['AGENT_NOT_FOUND', ERROR_TEXT.chosenAgentNotFound],
    ['AGENT_REVOKED', ERROR_TEXT.chosenAgentRevoked],
    ['AGENT_IN_OTHER_LOCATION', ERROR_TEXT.agentInOtherLocation],
    ['PRINTER_NOT_FOUND', ERROR_TEXT.printerNotFound],
    ['OWNER_ONLY', ERROR_TEXT.ownerOnly],
    ['VALIDATION_FAILED', ERROR_TEXT.validation],
  ] as const)('saving: %s', (code, text) => {
    expect(savePrinterError(code)).toBe(text);
  });

  it('a malformed printer id is a missing printer; an exhausted QR says so', () => {
    expect(printerPathError('VALIDATION_FAILED')).toBe(ERROR_TEXT.printerNotFound);
    expect(printerPathError('QR_VERSION_EXHAUSTED')).toBe(ERROR_TEXT.qrVersionExhausted);
    expect(printerPathError('NETWORK_ERROR')).toBe(ERROR_TEXT.network);
  });
});

describe('test page', () => {
  const price = (paperSize: 'LETTER' | 'LEGAL' | 'TABLOID', colorMode: 'BW' | 'COLOR') => ({ paperSize, colorMode, perImpressionCents: 15 });
  const ready = { linked: true, enabled: true, status: 'ONLINE' as const, statusReasons: [] as string[], prices: [price('LETTER', 'BW')] };

  it('offers only the paper sizes and colors with a price, Letter and black and white first', () => {
    const prices = [price('TABLOID', 'COLOR'), price('LETTER', 'COLOR'), price('LETTER', 'BW')];
    expect(testPageChoices({ prices })).toEqual([
      { paperSize: 'LETTER', colorMode: 'BW' },
      { paperSize: 'LETTER', colorMode: 'COLOR' },
      { paperSize: 'TABLOID', colorMode: 'COLOR' },
    ]);
    expect(testPageChoices({ prices: [] })).toEqual([]);
  });

  it('a ready printer with a price can print one', () => {
    expect(testPageBlocker(ready)).toBeNull();
  });

  it('says what to fix first: the printer before the price', () => {
    expect(testPageBlocker({ ...ready, enabled: false, linked: false, prices: [] })).toMatch(/is off/);
    expect(testPageBlocker({ ...ready, linked: false, status: 'OFFLINE', prices: [] })).toMatch(/Link it/);
    expect(testPageBlocker({ ...ready, status: 'ERROR' })).toMatch(/problem/);
    expect(testPageBlocker({ ...ready, status: 'OFFLINE', prices: [] })).toMatch(/offline/);
    expect(testPageBlocker({ ...ready, prices: [] })).toMatch(/Add a price first/);
  });

  it("says what the printer reports when that's what stops it (D-155)", () => {
    expect(testPageBlocker({ ...ready, status: 'ERROR', statusReasons: ['media-empty-error'] })).toBe('The printer says: out of paper. Fix it and try again.');
    expect(testPageBlocker({ ...ready, status: 'OFFLINE', statusReasons: ['agent-silent'] })).toBe(
      "The printer is offline. Its connector stopped reporting: the shop's PC may be off or without internet.",
    );
    expect(testPageBlocker({ ...ready, status: 'ERROR', statusReasons: ['none'] })).toBe('The printer reports a problem. Fix it and try again.');
  });

  it('lists before printing what a printer that can print reports, and only then (D-157)', () => {
    expect(testPageReports({ ...ready, statusReasons: ['toner-low-report'] })).toEqual([{ glyph: 'toner', tone: 'warn', text: 'Toner is low', codes: [], moreCodes: 0 }]);
    expect(testPageReports(ready)).toEqual([]);
    expect(testPageReports({ ...ready, statusReasons: ['none'] })).toEqual([]);
    // Something blocks the test: the blocker says it, not the list.
    expect(testPageReports({ ...ready, status: 'ERROR', statusReasons: ['media-jam-error'] })).toEqual([]);
    expect(testPageReports({ ...ready, prices: [], statusReasons: ['toner-low'] })).toEqual([]);
  });

  it('puts the refusals a shop can fix in plain words, and keeps any other as the API said it', () => {
    expect(testPageFailureText('PRICE_NOT_CONFIGURED')).toMatch(/no price for that paper and color/);
    expect(testPageFailureText('PRINTER_NOT_ACCEPTING_ORDERS')).toMatch(/stopped taking orders/);
    expect(testPageFailureText('PRINTER_UNAVAILABLE')).toMatch(/stopped taking orders/);
    expect(testPageFailureText('file not accepted (REJECTED)')).toBe('Failed: file not accepted (REJECTED)');
  });
});

const price = (paperSize: 'LETTER' | 'LEGAL' | 'TABLOID', colorMode: 'BW' | 'COLOR', perImpressionCents: number) => ({
  paperSize,
  colorMode,
  perImpressionCents,
});

const readyPrinter = {
  name: 'Front desk',
  linked: true,
  enabled: true,
  status: 'ONLINE' as const,
  statusReasons: [] as string[],
  prices: [price('LETTER', 'BW', 15)],
};

describe('readyForCustomers', () => {
  it('needs a price on top of taking orders: without one the checkout has nothing to quote', () => {
    expect(readyForCustomers(readyPrinter)).toBe(true);
    expect(readyForCustomers({ ...readyPrinter, prices: [] })).toBe(false);
    expect(readyForCustomers({ ...readyPrinter, enabled: false })).toBe(false);
    expect(readyForCustomers({ ...readyPrinter, status: 'OFFLINE' })).toBe(false);
  });
});

describe('printerReadiness', () => {
  it('says the first thing to fix first', () => {
    const off = printerReadiness({ ...readyPrinter, enabled: false, linked: false, prices: [] });
    expect(off).toMatchObject({ group: 'off', tone: 'idle', glyph: 'off', label: 'Off' });
    expect(printerReadiness({ ...readyPrinter, linked: false, status: 'OFFLINE', prices: [] })).toMatchObject({
      group: 'look',
      glyph: 'not-linked',
      label: 'Not linked',
      fix: 'link',
    });
    expect(printerReadiness({ ...readyPrinter, status: 'ERROR', statusReasons: ['media-empty'] })).toMatchObject({
      group: 'look',
      tone: 'bad',
      glyph: 'problem',
      detail: 'The printer says: out of paper.',
    });
    expect(printerReadiness({ ...readyPrinter, status: 'OFFLINE', prices: [] })).toMatchObject({ group: 'look', glyph: 'offline', label: 'Offline' });
    expect(printerReadiness({ ...readyPrinter, prices: [] })).toMatchObject({ group: 'look', glyph: 'needs-prices', label: 'Needs prices', fix: 'prices' });
  });

  it('says when its detail is only the status reasons, which the printer page lists instead (D-157)', () => {
    expect(printerReadiness({ ...readyPrinter, status: 'ERROR', statusReasons: ['media-empty'] }).detailFromReasons).toBe(true);
    expect(printerReadiness({ ...readyPrinter, status: 'ERROR' }).detailFromReasons).toBe(false);
    expect(printerReadiness({ ...readyPrinter, status: 'OFFLINE', statusReasons: ['agent-silent'] }).detailFromReasons).toBe(true);
    expect(printerReadiness({ ...readyPrinter, statusReasons: ['toner-low'] }).detailFromReasons).toBe(true);
    // Its own words stay: off, or without prices, it says so whatever the printer reports.
    expect(printerReadiness({ ...readyPrinter, enabled: false, statusReasons: ['toner-low'] }).detailFromReasons).toBe(false);
    expect(printerReadiness({ ...readyPrinter, prices: [], statusReasons: ['toner-low'] }).detailFromReasons).toBe(false);
  });

  it('is ready when it takes orders and has a price, with the printer\'s own warnings in amber', () => {
    expect(printerReadiness(readyPrinter)).toMatchObject({ group: 'ready', tone: 'ok', glyph: 'ready', detail: 'Taking orders', detailIsWarning: false });
    expect(printerReadiness({ ...readyPrinter, statusReasons: ['media-low'] })).toMatchObject({
      group: 'ready',
      detail: 'The printer says: paper is low.',
      detailIsWarning: true,
    });
  });

  it('agrees with readyForCustomers', () => {
    const cases = [readyPrinter, { ...readyPrinter, prices: [] }, { ...readyPrinter, enabled: false }, { ...readyPrinter, status: 'ERROR' as const }];
    for (const printer of cases) expect(printerReadiness(printer).group === 'ready').toBe(readyForCustomers(printer));
  });
});

describe('notReadyNote', () => {
  it('names the first two printers that are not ready and counts the rest', () => {
    const printers = [
      readyPrinter,
      { ...readyPrinter, name: 'Back office', prices: [] },
      { ...readyPrinter, name: 'Lobby', enabled: false },
      { ...readyPrinter, name: 'Annex', status: 'OFFLINE' as const },
    ];
    expect(notReadyNote(printers)).toBe('Back office needs prices. Lobby is off. 1 more needs a look.');
    expect(notReadyNote(printers.slice(0, 3))).toBe('Back office needs prices. Lobby is off.');
  });

  it('says so when all are ready, or when there are none', () => {
    expect(notReadyNote([readyPrinter])).toBe('It is taking orders.');
    expect(notReadyNote([readyPrinter, { ...readyPrinter, name: 'Annex' }])).toBe('All of them are taking orders.');
    expect(notReadyNote([])).toBe('No printers yet.');
  });
});

describe('printersByAttention', () => {
  it('puts what needs a look first and what is off last, keeping the list order otherwise', () => {
    const printers = [
      { ...readyPrinter, name: 'A' },
      { ...readyPrinter, name: 'Off', enabled: false },
      { ...readyPrinter, name: 'B' },
      { ...readyPrinter, name: 'No prices', prices: [] },
    ];
    expect(printersByAttention(printers).map((p) => p.name)).toEqual(['No prices', 'A', 'B', 'Off']);
  });
});

describe('the tabs and search of the printers page', () => {
  const printers = [
    { ...readyPrinter, name: 'Front desk', model: 'TASKalfa 2554ci' },
    { ...readyPrinter, name: 'Lobby', model: null, enabled: false },
    { ...readyPrinter, name: 'Back office', model: 'imageCLASS', prices: [] },
  ];

  it('counts each tab', () => {
    expect(printerFilterCounts(printers)).toEqual({ all: 3, ready: 1, look: 1, off: 1 });
  });

  it('filters by group and searches name and model, ignoring case', () => {
    expect(printers.filter((p) => matchesPrinterFilter(p, 'off', '')).map((p) => p.name)).toEqual(['Lobby']);
    expect(printers.filter((p) => matchesPrinterFilter(p, 'all', ' taskALFA ')).map((p) => p.name)).toEqual(['Front desk']);
    expect(printers.filter((p) => matchesPrinterFilter(p, 'ready', 'lobby'))).toEqual([]);
  });
});

describe('printerModelText', () => {
  it('puts brand and model in one line, without saying the brand twice', () => {
    expect(printerModelText({ vendor: 'KYOCERA', model: 'TASKalfa 2554ci' })).toBe('Kyocera TASKalfa 2554ci');
    expect(printerModelText({ vendor: 'KYOCERA', model: 'KYOCERA ECOSYS M5526cdw' })).toBe('KYOCERA ECOSYS M5526cdw');
    expect(printerModelText({ vendor: 'KONICA_MINOLTA', model: 'Konica Minolta bizhub C300i' })).toBe('Konica Minolta bizhub C300i');
    expect(printerModelText({ vendor: 'KONICA_MINOLTA', model: null })).toBe('Konica Minolta');
    expect(printerModelText({ vendor: 'OTHER', model: 'HP LaserJet' })).toBe('HP LaserJet');
    expect(printerModelText({ vendor: 'OTHER', model: null })).toBe('');
  });
});

describe('pricesNote', () => {
  it('says the minimum order, or that customers cannot order yet', () => {
    const price = { paperSize: 'LETTER', colorMode: 'BW', perImpressionCents: 15 } as const;
    expect(pricesNote({ prices: [price], minimumOrderCents: 100 })).toBe('Per printed side. Minimum order $1.00.');
    expect(pricesNote({ prices: [price], minimumOrderCents: 0 })).toBe('Per printed side. No minimum order.');
    expect(pricesNote({ prices: [], minimumOrderCents: 0 })).toBe("No prices yet: customers can't order from it until it has them.");
  });
});

describe('poweredOnText', () => {
  it('says whether it takes orders now, or what it still needs first', () => {
    expect(poweredOnText(readyPrinter)).toEqual({ text: 'Front desk is on and taking orders.', fix: null });
    expect(poweredOnText({ ...readyPrinter, prices: [] })).toEqual({
      text: "Front desk is on, but customers can't order until it has prices.",
      fix: 'prices',
    });
    expect(poweredOnText({ ...readyPrinter, linked: false, prices: [] }).text).toBe("Front desk is on. Link it to a printer on your shop's network.");
  });
});

describe('priceSummary and priceOf', () => {
  it('gives the lowest price per color and whether other paper sizes cost more', () => {
    const prices = [price('LETTER', 'BW', 15), price('LEGAL', 'BW', 20), price('LETTER', 'COLOR', 50)];
    expect(priceSummary(prices)).toEqual({ BW: { cents: 15, from: true }, COLOR: { cents: 50, from: false } });
    expect(priceSummary([price('TABLOID', 'COLOR', 90)])).toEqual({ BW: null, COLOR: { cents: 90, from: false } });
    expect(priceSummary([])).toEqual({ BW: null, COLOR: null });
  });

  it('finds the price of one paper size and color', () => {
    const prices = [price('LETTER', 'BW', 15), price('LEGAL', 'COLOR', 60)];
    expect(priceOf(prices, 'LETTER', 'BW')).toBe(15);
    expect(priceOf(prices, 'LETTER', 'COLOR')).toBeNull();
  });
});

describe('adding a printer from a found device', () => {
  const device = {
    uri: 'ipp://192.168.1.62:631/ipp/print',
    deviceUuid: '4509a320-00a0-008f-00b6-002507510eca',
    name: '  Canon MF455dw  ',
    makeAndModel: 'Canon imageCLASS MF455dw',
  };

  it('reads the brand from what the device calls itself', () => {
    expect(vendorFromDevice('KYOCERA ECOSYS M5526cdw')).toBe('KYOCERA');
    expect(vendorFromDevice('Konica Minolta bizhub C258')).toBe('KONICA_MINOLTA');
    expect(vendorFromDevice('bizhub 4000i')).toBe('KONICA_MINOLTA');
    expect(vendorFromDevice('Canon imageCLASS MF455dw')).toBe('OTHER');
    expect(vendorFromDevice(null)).toBe('OTHER');
  });

  it('suggests its own name, else its model, within the 100 characters of the contract', () => {
    expect(suggestedPrinterName(device)).toBe('Canon MF455dw');
    expect(suggestedPrinterName({ name: '   ', makeAndModel: 'HP LaserJet' })).toBe('HP LaserJet');
    expect(suggestedPrinterName({ name: '', makeAndModel: null })).toBe('Printer');
    expect(suggestedPrinterName({ name: 'x'.repeat(140), makeAndModel: null })).toHaveLength(100);
  });

  it('creates it linked in one request: connector, address and uuid together (D-134)', () => {
    const body = printerFromDevice(device, { name: ' Back office ', locationId: 'loc-1', agentId: 'agent-1' });
    expect(body).toEqual({
      name: 'Back office',
      vendor: 'OTHER',
      model: 'Canon imageCLASS MF455dw',
      locationId: 'loc-1',
      agentId: 'agent-1',
      ippUri: 'ipp://192.168.1.62:631/ipp/print',
      deviceUuid: '4509a320-00a0-008f-00b6-002507510eca',
    });
    expect(printerFromDevice({ ...device, makeAndModel: null }, { name: 'A', locationId: 'l', agentId: 'a' }).model).toBeNull();
  });
});

describe('adding a printer by hand (D-153)', () => {
  const fields = { name: '  Front desk ', vendor: 'OTHER' as const, model: '  ', locationId: 'loc-1' };

  it('links a typed address through the connector, with no device check', () => {
    expect(typedPrinter(fields, { agentId: 'agent-1', uri: 'ipp://192.168.1.80:631/ipp/print' })).toEqual({
      name: 'Front desk',
      vendor: 'OTHER',
      model: null,
      locationId: 'loc-1',
      agentId: 'agent-1',
      ippUri: 'ipp://192.168.1.80:631/ipp/print',
      deviceUuid: null,
    });
  });

  it('leaves the link out when it is linked later', () => {
    expect(typedPrinter({ ...fields, model: ' TASKalfa 2554ci ' }, null)).toEqual({
      name: 'Front desk',
      vendor: 'OTHER',
      model: 'TASKalfa 2554ci',
      locationId: 'loc-1',
    });
  });
});

describe('after adding a printer (D-153)', () => {
  const price = { paperSize: 'LETTER' as const, colorMode: 'BW' as const, perImpressionCents: 10 };

  it('asks for the link first, then the prices, then a test page', () => {
    expect(nextSetupStep({ linked: false, prices: [price] })).toBe('link');
    expect(nextSetupStep({ linked: true, prices: [] })).toBe('prices');
    expect(nextSetupStep({ linked: true, prices: [price] })).toBe('test');
  });

  it('reads Offline as "wait" only for a few minutes after linking', () => {
    const linkedAt = '2026-12-10T12:00:00.000Z';
    const fresh = { linked: true, status: 'OFFLINE' as const, statusChangedAt: null, createdAt: linkedAt };
    const at = Date.parse(linkedAt);
    expect(waitingForFirstReport(fresh, at + 30_000)).toBe(true);
    expect(waitingForFirstReport(fresh, at + FIRST_REPORT_MS)).toBe(false);
    expect(waitingForFirstReport({ ...fresh, statusChangedAt: '2026-12-10T12:10:00.000Z' }, at + 11 * 60_000)).toBe(true);
    expect(waitingForFirstReport({ ...fresh, status: 'ONLINE' }, at)).toBe(false);
    expect(waitingForFirstReport({ ...fresh, linked: false }, at)).toBe(false);
  });
});
