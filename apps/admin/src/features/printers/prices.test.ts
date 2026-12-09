import { describe, expect, it } from 'vitest';
import { centsToDollarsInput, parseDollars, PriceForm, priceFormFrom, priceListBodyFrom } from './prices';

describe('parseDollars', () => {
  it.each([
    ['0.15', 15],
    ['$0.15', 15],
    [' 1 ', 100],
    ['1.5', 150],
    ['.5', 50],
    ['12.30', 1230],
    ['0.07', 7],
    ['10.', 1000],
  ])('%s → %i cents, read from the digits and never through a float', (text, cents) => {
    expect(parseDollars(text)).toBe(cents);
  });

  it.each(['', '.', 'abc', '-1', '0.155', '1,50', '1e2', '123456'])('rejects %s', (text) => {
    expect(parseDollars(text)).toBeNull();
  });
});

describe('centsToDollarsInput', () => {
  it.each([
    [15, '0.15'],
    [100, '1.00'],
    [1230, '12.30'],
    [0, '0.00'],
  ])('%i → %s', (cents, text) => {
    expect(centsToDollarsInput(cents)).toBe(text);
  });
});

const printer = {
  minimumOrderCents: 100,
  prices: [
    { paperSize: 'LETTER' as const, colorMode: 'BW' as const, perImpressionCents: 15 },
    { paperSize: 'LETTER' as const, colorMode: 'COLOR' as const, perImpressionCents: 75 },
  ],
};

describe('the price form (D-120)', () => {
  it('shows every paper size and color, with the current prices offered', () => {
    const form = priceFormFrom(printer);
    expect(form.minimumOrder).toBe('1.00');
    expect(form.rows).toHaveLength(6);
    expect(form.rows.filter((row) => row.offered).map((row) => [row.paperSize, row.colorMode, row.price])).toEqual([
      ['LETTER', 'BW', '0.15'],
      ['LETTER', 'COLOR', '0.75'],
    ]);
  });

  it('sends the whole list in cents, without the sizes that are not offered', () => {
    const form = priceFormFrom(printer);
    const legalBw = form.rows.findIndex((row) => row.paperSize === 'LEGAL' && row.colorMode === 'BW');
    form.rows[legalBw] = { paperSize: 'LEGAL', colorMode: 'BW', offered: true, price: '0.2' };
    form.rows[1] = { ...form.rows[1]!, offered: false };

    expect(priceListBodyFrom(form)).toEqual({
      minimumOrderCents: 100,
      prices: [
        { paperSize: 'LETTER', colorMode: 'BW', perImpressionCents: 15 },
        { paperSize: 'LEGAL', colorMode: 'BW', perImpressionCents: 20 },
      ],
    });
  });

  it('applies the bounds of SHOP_SETTING_BOUNDS, like the API', () => {
    const form = priceFormFrom(printer);
    form.rows[0] = { ...form.rows[0]!, price: '15.00' }; // a typo: $15 a side instead of $0.15
    form.minimumOrder = '30';
    const issues = PriceForm.safeParse(form).error?.issues.map((issue) => [issue.path.join('.'), issue.message]);
    expect(issues).toEqual([
      ['minimumOrder', 'From $0.00 to $25.00.'],
      ['rows.0.price', 'From $0.01 to $10.00.'],
    ]);
    expect(priceListBodyFrom(form)).toBeNull();
  });

  it('refuses a free side: at $0 the platform fee would be 0 too', () => {
    const form = priceFormFrom(printer);
    form.rows[0] = { ...form.rows[0]!, price: '0' };
    expect(PriceForm.safeParse(form).success).toBe(false);
  });

  it('needs at least one offered size; ignores the price text of the others', () => {
    const form = priceFormFrom(printer);
    form.rows = form.rows.map((row) => ({ ...row, offered: false, price: 'not a price' }));
    expect(PriceForm.safeParse(form).error?.issues.map((issue) => issue.path.join('.'))).toEqual(['rows']);
  });
});
