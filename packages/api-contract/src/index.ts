/**
 * The HTTP contract between the API and its frontends (checkout and admin), D-121.
 * Frontends: import types (`import type { OrderResponse } from '@selfprint/api-contract'`) and they cost nothing
 * in the bundle; import a schema only to validate a form with the same rules as the API.
 */
export * from './common.ts';
export * from './errors.ts';
export * from './checkout.ts';
export * from './admin.ts';
export * from './routes.ts';
