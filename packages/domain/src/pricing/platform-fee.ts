import { percentOf, subtractCents, type Bps, type Cents } from '../shared/money.ts';
import type { Quote } from './quote.ts';

/** How the money of one order is split between the shop (merchant) and the platform. */
export interface FeeSplit {
  /** Sent to the payment provider as the application fee (Square app_fee_money). */
  readonly platformFee: Cents;
  /** What the shop keeps before the provider's own card fees. Includes the tax it must remit. */
  readonly merchantGross: Cents;
}

/**
 * Commission is a percentage of the pre-tax subtotal: tax belongs to the state, not to the sale.
 * The fee rate comes from the shop's plan (subscription tier), stored as basis points.
 */
export function splitFees(q: Quote, feeRate: Bps): FeeSplit {
  const platformFee = percentOf(q.subtotal, feeRate);
  return { platformFee, merchantGross: subtractCents(q.total, platformFee) };
}
