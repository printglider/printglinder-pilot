import { percentOf, type Bps, type Cents } from '../shared/money.ts';

/**
 * Port: how sales tax is computed. The quote does not know the tax rules, only asks this.
 * Florida uses a bracket table and a county surtax; the real implementation is pending
 * (see docs/decisiones/domain.md, "Pendientes").
 */
export interface TaxPolicy {
  taxFor(taxableAmount: Cents): Cents;
}

/** Flat rate with half-up rounding. Placeholder for development and tests, not valid for go-live. */
export function flatRateTax(rate: Bps): TaxPolicy {
  return { taxFor: (amount) => percentOf(amount, rate) };
}

export const NO_TAX: TaxPolicy = { taxFor: () => 0 as Cents };
