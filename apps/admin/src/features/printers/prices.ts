import { PriceListBody, type PrinterResponse } from '@selfprint/api-contract';
import { COLOR_MODES, PAPER_SIZES, SHOP_SETTING_BOUNDS, type ColorMode, type PaperSize } from '@selfprint/domain';
import { z } from 'zod';

/**
 * The price editor (D-120, D-142). The shop types dollars ("0.15"); the API takes integer cents (D-007). The text is
 * turned into cents by reading its digits, never through a float, and checked against SHOP_SETTING_BOUNDS, the same
 * bounds the contract applies. The body is checked against the contract's PriceListBody before it is sent.
 */

/** "0.15", "$1", ".5", "12.30" → cents. Anything else (more than two decimals, letters, negative) → null. */
export function parseDollars(text: string): number | null {
  const match = /^\$?\s*(\d{0,5})(?:\.(\d{0,2}))?$/.exec(text.trim());
  if (!match) return null;
  const [, whole = '', fraction = ''] = match;
  if (whole === '' && fraction === '') return null;
  return Number(whole || '0') * 100 + Number(fraction.padEnd(2, '0'));
}

/** Cents → the text of a dollars input: 15 → "0.15", 100 → "1.00". */
export function centsToDollarsInput(cents: number): string {
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
}

function dollarsBounds(setting: 'perImpressionCents' | 'minimumOrderCents') {
  const { min, max } = SHOP_SETTING_BOUNDS[setting];
  return { min, max, text: `From $${centsToDollarsInput(min)} to $${centsToDollarsInput(max)}.` };
}

export const PRICE_BOUNDS = { perSide: dollarsBounds('perImpressionCents'), minimumOrder: dollarsBounds('minimumOrderCents') };

export const PriceRow = z.object({ paperSize: z.enum(PAPER_SIZES), colorMode: z.enum(COLOR_MODES), offered: z.boolean(), price: z.string() });

export const PriceForm = z
  .object({ minimumOrder: z.string(), rows: z.array(PriceRow) })
  .superRefine((form, ctx) => {
    const minimum = parseDollars(form.minimumOrder);
    const bounds = PRICE_BOUNDS.minimumOrder;
    if (minimum === null) ctx.addIssue({ code: 'custom', path: ['minimumOrder'], message: 'Enter an amount in dollars, like 1.00.' });
    else if (minimum < bounds.min || minimum > bounds.max) ctx.addIssue({ code: 'custom', path: ['minimumOrder'], message: bounds.text });

    form.rows.forEach((row, i) => {
      if (!row.offered) return;
      const cents = parseDollars(row.price);
      const perSide = PRICE_BOUNDS.perSide;
      if (cents === null) ctx.addIssue({ code: 'custom', path: ['rows', i, 'price'], message: 'Enter an amount in dollars, like 0.15.' });
      else if (cents < perSide.min || cents > perSide.max) ctx.addIssue({ code: 'custom', path: ['rows', i, 'price'], message: perSide.text });
    });

    if (!form.rows.some((row) => row.offered)) {
      ctx.addIssue({
        code: 'custom',
        path: ['rows'],
        message: 'Offer at least one paper size. To stop orders for a while, turn the printer off instead.',
      });
    }
  });
export type PriceForm = z.infer<typeof PriceForm>;

/** Every paper size and color, filled with the printer's current prices; the missing ones start unoffered. */
export function priceFormFrom(printer: Pick<PrinterResponse, 'prices' | 'minimumOrderCents'>): PriceForm {
  const rows = PAPER_SIZES.flatMap((paperSize: PaperSize) =>
    COLOR_MODES.map((colorMode: ColorMode) => {
      const current = printer.prices.find((p) => p.paperSize === paperSize && p.colorMode === colorMode);
      return { paperSize, colorMode, offered: current !== undefined, price: current ? centsToDollarsInput(current.perImpressionCents) : '' };
    }),
  );
  return { minimumOrder: centsToDollarsInput(printer.minimumOrderCents), rows };
}

/** The PUT body, checked against the contract. Null if the form is not valid (the resolver already said why). */
export function priceListBodyFrom(form: PriceForm): PriceListBody | null {
  const body = {
    minimumOrderCents: parseDollars(form.minimumOrder),
    prices: form.rows
      .filter((row) => row.offered)
      .map((row) => ({ paperSize: row.paperSize, colorMode: row.colorMode, perImpressionCents: parseDollars(row.price) })),
  };
  const parsed = PriceListBody.safeParse(body);
  return parsed.success ? parsed.data : null;
}
