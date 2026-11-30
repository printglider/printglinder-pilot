import { Inject, Injectable } from '@nestjs/common';
import { bps, flatRateTax, type TaxPolicy } from '@selfprint/domain';
import { ENV, type Env } from '../../../config/env.js';
import type { TaxPolicyResolver } from '../application/tax.port.js';

/**
 * TEMPORARY (D-063): same flat rate for every county, from SALES_TAX_BPS.
 * Must be replaced by the Florida bracket + county surtax rule (or the payment provider's tax)
 * before go-live. The env schema refuses to start in production without an explicit rate.
 */
@Injectable()
export class PlaceholderTaxResolver implements TaxPolicyResolver {
  private readonly policy: TaxPolicy;

  constructor(@Inject(ENV) env: Env) {
    this.policy = flatRateTax(bps(env.SALES_TAX_BPS));
  }

  forCounty(): TaxPolicy {
    return this.policy;
  }
}
