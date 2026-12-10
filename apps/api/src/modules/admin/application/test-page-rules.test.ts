import { describe, expect, it } from 'vitest';
import { testPageRefusal, type TestPagePrinter } from './test-page-rules.js';

describe('testPageRefusal', () => {
  const ready: TestPagePrinter = {
    enabled: true,
    agentId: 'A1',
    ippUri: 'ipp://10.0.0.5/ipp/print',
    status: 'ONLINE',
    prices: [{ paperSize: 'LETTER', colorMode: 'BW' }],
  };
  const letterBw = { paperSize: 'LETTER', colorMode: 'BW' } as const;

  it('prints on an enabled, linked and ONLINE printer with a price for that paper and color', () => {
    expect(testPageRefusal(ready, letterBw)).toBeNull();
  });

  it('refuses what a customer could not order either: disabled, not linked, offline or in error', () => {
    expect(testPageRefusal({ ...ready, enabled: false }, letterBw)).toBe('PRINTER_NOT_ACCEPTING_ORDERS');
    expect(testPageRefusal({ ...ready, agentId: null }, letterBw)).toBe('PRINTER_NOT_ACCEPTING_ORDERS');
    expect(testPageRefusal({ ...ready, ippUri: null }, letterBw)).toBe('PRINTER_NOT_ACCEPTING_ORDERS');
    expect(testPageRefusal({ ...ready, status: 'OFFLINE' }, letterBw)).toBe('PRINTER_NOT_ACCEPTING_ORDERS');
    expect(testPageRefusal({ ...ready, status: 'ERROR' }, letterBw)).toBe('PRINTER_NOT_ACCEPTING_ORDERS');
  });

  it('refuses a paper and color without a price, and a printer without any price', () => {
    expect(testPageRefusal(ready, { paperSize: 'LETTER', colorMode: 'COLOR' })).toBe('PRICE_NOT_CONFIGURED');
    expect(testPageRefusal(ready, { paperSize: 'LEGAL', colorMode: 'BW' })).toBe('PRICE_NOT_CONFIGURED');
    expect(testPageRefusal({ ...ready, prices: [] }, letterBw)).toBe('PRICE_NOT_CONFIGURED');
  });

  it('a printer that cannot print says so before the price is looked at', () => {
    expect(testPageRefusal({ ...ready, status: 'OFFLINE', prices: [] }, letterBw)).toBe('PRINTER_NOT_ACCEPTING_ORDERS');
  });
});
