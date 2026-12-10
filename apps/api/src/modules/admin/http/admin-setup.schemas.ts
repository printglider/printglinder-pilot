import * as contract from '@selfprint/api-contract';
import { z } from 'zod';

/**
 * Request bodies of the shop setup (block 6b). The rules live in @selfprint/api-contract (D-121), where the admin
 * frontend uses them too. Here only the API's own adaptation is added: PATCH bodies drop the keys whose value is
 * undefined, so the repositories get `field?: T` (exactOptionalPropertyTypes).
 */

/**
 * Drops keys whose value is undefined. JSON has no undefined, so it only matters to TypeScript: the result has
 * `field?: T` instead of `field?: T | undefined`, as the repository expects.
 */
function compact<T extends object>(value: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as { [K in keyof T]?: Exclude<T[K], undefined> };
}

export const ShopPatchBody = contract.ShopPatchBody.transform(compact);
export const LocationCreateBody = contract.LocationCreateBody;
export const LocationPatchBody = contract.LocationPatchBody.transform(compact);
export const PrinterCreateBody = contract.PrinterCreateBody;
export const PrinterPatchBody = contract.PrinterPatchBody.transform(compact);
export const PriceListBody = contract.PriceListBody;
export const TestPageBody = contract.TestPageBody;
export const AgentCreateBody = contract.AgentCreateBody;
export const ResolutionBody = contract.ResolutionBody;
/** The body is optional: a POST with none starts a search without probes (D-132). */
export const PrinterDiscoveryBody = z.preprocess((value) => value ?? {}, contract.PrinterDiscoveryBody);
