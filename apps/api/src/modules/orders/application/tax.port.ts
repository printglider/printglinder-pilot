import type { TaxPolicy } from '@selfprint/domain';

/** Picks the sales-tax rule for a store. Florida: depends on the county surtax (D-016, D-063). */
export interface TaxPolicyResolver {
  forCounty(county: string): TaxPolicy;
}

export const TAX_POLICY_RESOLVER = Symbol('TAX_POLICY_RESOLVER');
