import { ApiError, routes } from '@selfprint/api-contract';
import { API_URL } from '@/lib/config';
import { buildPath } from './client';

/**
 * Pilot (D-155): deletes the panel already offers on routes the core doesn't have yet. They are asked to the tech
 * lead and are not in the contract, so they can't go through `api()` (D-136): this is the one place that calls
 * them. Once the contract has a route, its delete moves to `api()` and leaves this file.
 */
const PENDING_DELETE_PATHS = {
  location: '/admin/tenants/{tenantId}/locations/{locationId}',
  printer: '/admin/tenants/{tenantId}/printers/{printerId}',
} as const;

export type PendingDeleteKind = keyof typeof PENDING_DELETE_PATHS;

/** A path with its parameter names left out: the route is the same whatever the contract calls them. */
const pathShape = (path: string) => path.replace(/\{\w+\}/g, '{}');

/**
 * Whether the contract has the delete yet. Until it does, the panel says it's coming without calling: the API lets a
 * browser use only the contract's methods (CORS, D-124), so the browser would block the call anyway.
 */
export function contractHasDelete(kind: PendingDeleteKind, table: Readonly<Record<string, { readonly method: string; readonly path: string }>> = routes): boolean {
  const shape = pathShape(PENDING_DELETE_PATHS[kind]);
  return Object.values(table).some((route) => route.method === 'DELETE' && pathShape(route.path) === shape);
}

export interface PendingDeleteParams {
  location: { readonly tenantId: string; readonly locationId: string };
  printer: { readonly tenantId: string; readonly printerId: string };
}

/** The 404 code each route already uses for it (contract routes.ts): with it, the route exists and the thing is gone. */
const GONE_CODES: Readonly<Record<PendingDeleteKind, string>> = { location: 'LOCATION_NOT_FOUND', printer: 'PRINTER_NOT_FOUND' };

/**
 * What the API answered. `refused` carries the status and the API's `code` (D-123), or null when the answer had
 * none; status 0 is no answer at all.
 */
export type PendingDeleteResult =
  | { readonly outcome: 'deleted' }
  | { readonly outcome: 'already-gone' }
  | { readonly outcome: 'not-available-yet' }
  | { readonly outcome: 'refused'; readonly status: number; readonly code: string | null };

export interface PendingDeleteOptions {
  /** The login's bearer token, asked on every call like the API client does (D-137). */
  readonly getToken: () => Promise<string | null>;
  /** Called on a 401, as the API client does: the login is gone or expired (D-156). */
  readonly onUnauthorized?: () => void;
  readonly baseUrl?: string;
  readonly fetch?: typeof fetch;
}

export async function pendingDelete<K extends PendingDeleteKind>(
  kind: K,
  params: PendingDeleteParams[K],
  options: PendingDeleteOptions,
): Promise<PendingDeleteResult> {
  const fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
  const url = (options.baseUrl ?? API_URL) + buildPath(PENDING_DELETE_PATHS[kind], params as Readonly<Record<string, string>>);
  const token = await options.getToken();
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  let response: Response;
  try {
    response = await fetchImpl(url, { method: 'DELETE', headers, cache: 'no-store' });
  } catch {
    return { outcome: 'refused', status: 0, code: null };
  }
  if (response.ok) return { outcome: 'deleted' };
  if (response.status === 401) options.onUnauthorized?.();

  const parsed = ApiError.safeParse(await response.json().catch(() => null));
  const code = parsed.success ? parsed.data.code : null;
  // The core answers a route it doesn't have with 404 NOT_FOUND (GENERIC_ERROR_CODES); 405 if something in between
  // knows the path for other methods only. A 404 with the route's own code is a real answer: it's already gone. A 404
  // with neither code may not come from the core at all, so it is refused like any other answer (D-156).
  if (response.status === 404 && code === GONE_CODES[kind]) return { outcome: 'already-gone' };
  if (response.status === 405 || (response.status === 404 && code === 'NOT_FOUND')) return { outcome: 'not-available-yet' };
  return { outcome: 'refused', status: response.status, code };
}
