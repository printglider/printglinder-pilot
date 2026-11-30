import { describe, expect, it } from 'vitest';
import { bps, cents } from '../shared/money.ts';
import { splitFees } from './platform-fee.ts';
import type { PriceList } from './price-list.ts';
import type { PrintOptions } from './print-options.ts';
import { quote } from './quote.ts';
import { flatRateTax, NO_TAX } from './tax-policy.ts';

const priceList: PriceList = {
  perImpression: {
    LETTER: { BW: cents(15), COLOR: cents(75) },
    LEGAL: { BW: cents(20) },
  },
  minimumOrder: cents(100),
};

const letterBw: PrintOptions = { paperSize: 'LETTER', colorMode: 'BW', duplex: false, copies: 1 };

describe('quote', () => {
  it('charges per printed side times copies', () => {
    const q = quote({ pageCount: 10, options: { ...letterBw, copies: 2 }, priceList, tax: NO_TAX });
    expect(q.impressions).toBe(20);
    expect(q.subtotal).toBe(300);
    expect(q.minimumAdjustment).toBe(0);
  });

  it('duplex saves paper but not price', () => {
    const q = quote({ pageCount: 5, options: { ...letterBw, duplex: true }, priceList, tax: NO_TAX });
    expect(q.sheets).toBe(3);
    expect(q.impressions).toBe(5);
  });

  it('raises small orders to the shop minimum', () => {
    const q = quote({ pageCount: 2, options: letterBw, priceList, tax: NO_TAX });
    expect(q.printSubtotal).toBe(30);
    expect(q.minimumAdjustment).toBe(70);
    expect(q.total).toBe(100);
  });

  it('adds tax on the subtotal', () => {
    const q = quote({ pageCount: 10, options: { ...letterBw, colorMode: 'COLOR' }, priceList, tax: flatRateTax(bps(700)) });
    expect(q.subtotal).toBe(750);
    expect(q.tax).toBe(53); // 52.5 rounded half up
    expect(q.total).toBe(803);
  });

  it('rejects combinations the printer does not offer', () => {
    expect(() =>
      quote({ pageCount: 1, options: { ...letterBw, paperSize: 'LEGAL', colorMode: 'COLOR' }, priceList, tax: NO_TAX }),
    ).toThrow(expect.objectContaining({ code: 'PRICE_NOT_CONFIGURED' }));
  });

  it('enforces page and copy limits', () => {
    const limits = { maxPages: 50, maxCopies: 5 };
    expect(() => quote({ pageCount: 51, options: letterBw, priceList, tax: NO_TAX, limits })).toThrow(
      expect.objectContaining({ code: 'DOCUMENT_TOO_LARGE' }),
    );
    expect(() => quote({ pageCount: 1, options: { ...letterBw, copies: 6 }, priceList, tax: NO_TAX, limits })).toThrow(
      expect.objectContaining({ code: 'INVALID_PRINT_OPTIONS' }),
    );
  });
});

describe('fee split', () => {
  it('takes commission on the pre-tax subtotal', () => {
    const q = quote({ pageCount: 10, options: { ...letterBw, colorMode: 'COLOR' }, priceList, tax: flatRateTax(bps(700)) });
    const split = splitFees(q, bps(500)); // 5 %
    expect(split.platformFee).toBe(38); // 5 % of 750 = 37.5 -> 38
    expect(split.merchantGross).toBe(803 - 38);
  });
});
