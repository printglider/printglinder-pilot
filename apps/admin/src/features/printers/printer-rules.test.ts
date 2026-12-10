import { describe, expect, it } from 'vitest';
import { ERROR_TEXT } from '@/lib/api/error-messages';
import {
  notTakingOrdersReason,
  printerPathError,
  savePrinterError,
  statusReasonsText,
  takesOrders,
  testPageBlocker,
  testPageChoices,
  testPageFailureText,
} from './printer-rules';

describe('takesOrders (D-131)', () => {
  it('only when linked, enabled and online', () => {
    expect(takesOrders({ linked: true, enabled: true, status: 'ONLINE' })).toBe(true);
    expect(takesOrders({ linked: false, enabled: true, status: 'ONLINE' })).toBe(false);
    expect(takesOrders({ linked: true, enabled: false, status: 'ONLINE' })).toBe(false);
    expect(takesOrders({ linked: true, enabled: true, status: 'OFFLINE' })).toBe(false);
    expect(takesOrders({ linked: true, enabled: true, status: 'ERROR' })).toBe(false);
  });

  it('says what to fix first', () => {
    expect(notTakingOrdersReason({ linked: false, enabled: false, status: 'OFFLINE' })).toBe('Disabled');
    expect(notTakingOrdersReason({ linked: false, enabled: true, status: 'OFFLINE' })).toBe('Not linked to a device');
    expect(notTakingOrdersReason({ linked: true, enabled: true, status: 'ONLINE' })).toBeNull();
  });

  it("doesn't repeat the status badge beside it", () => {
    expect(notTakingOrdersReason({ linked: true, enabled: true, status: 'OFFLINE' })).toBe('Not taking orders');
    expect(notTakingOrdersReason({ linked: true, enabled: true, status: 'ERROR' })).toBe('Not taking orders');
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

  it("shows the printer's own IPP reasons as they come", () => {
    expect(statusReasonsText(['media-empty', 'toner-low'])).toBe('Reported by the printer: media-empty, toner-low.');
    expect(statusReasonsText(['agent-silent', 'media-jam'])).toMatch(/stopped reporting.*Reported by the printer: media-jam\.$/);
  });

  it('a reason named like an Object property is still a printer reason', () => {
    expect(statusReasonsText(['constructor'])).toBe('Reported by the printer: constructor.');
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
  const ready = { linked: true, enabled: true, status: 'ONLINE' as const, prices: [price('LETTER', 'BW')] };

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
    expect(testPageBlocker({ ...ready, enabled: false, linked: false, prices: [] })).toMatch(/disabled/);
    expect(testPageBlocker({ ...ready, linked: false, status: 'OFFLINE', prices: [] })).toMatch(/Link it/);
    expect(testPageBlocker({ ...ready, status: 'ERROR' })).toMatch(/problem/);
    expect(testPageBlocker({ ...ready, status: 'OFFLINE', prices: [] })).toMatch(/offline/);
    expect(testPageBlocker({ ...ready, prices: [] })).toMatch(/Add a price first/);
  });

  it('puts the refusals a shop can fix in plain words, and keeps any other as the API said it', () => {
    expect(testPageFailureText('PRICE_NOT_CONFIGURED')).toMatch(/no price for that paper and color/);
    expect(testPageFailureText('PRINTER_NOT_ACCEPTING_ORDERS')).toMatch(/stopped taking orders/);
    expect(testPageFailureText('PRINTER_UNAVAILABLE')).toMatch(/stopped taking orders/);
    expect(testPageFailureText('file not accepted (REJECTED)')).toBe('Failed: file not accepted (REJECTED)');
  });
});
