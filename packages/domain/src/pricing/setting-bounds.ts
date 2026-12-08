/**
 * What a shop may type in the admin for a printer's prices and limits (D-120).
 * The bounds catch typos ($15.00 a side instead of $0.15), they are not business choices:
 * - there is no free printing: at 0 the platform's commission would be 0 too;
 * - the minimum order protects the shop from card fees on tiny orders (PriceList.minimumOrder).
 * The API validates with them; the admin frontend can import them to warn before sending.
 */
export const SHOP_SETTING_BOUNDS = {
  perImpressionCents: { min: 1, max: 1000 },
  minimumOrderCents: { min: 0, max: 2500 },
  maxPages: { min: 1, max: 500 },
  maxCopies: { min: 1, max: 100 },
} as const;

export type ShopSetting = keyof typeof SHOP_SETTING_BOUNDS;

export function withinBounds(setting: ShopSetting, value: number): boolean {
  const { min, max } = SHOP_SETTING_BOUNDS[setting];
  return Number.isInteger(value) && value >= min && value <= max;
}
