import { ApiError, contractProblems, routes, type BodyOf, type ErrorCodeOf, type RouteId, type SuccessOf } from '@selfprint/api-contract';

/**
 * The admin's only way to call the API (D-136): a small `fetch` typed by the contract's route table.
 * - method and path come from `routes`, so a route can only be called the way the contract says;
 * - `params` and `body` are typed per route (`BodyOf`), and the result is `SuccessOf<route>`;
 * - any non-2xx answer throws `ApiRequestError` with the API's `code` (D-123). The interface decides by `code`,
 *   never by `message`, which is never shown.
 */

/** Codes the client produces itself, when there is no API answer to read a `code` from. */
export const CLIENT_ERROR_CODES = {
  /** The request never got an answer: no network, the API is down, or CORS blocked it. */
  NETWORK_ERROR: 0,
  /** Something answered, but not with the contract's error shape (a proxy's HTML page, for example). */
  UNEXPECTED_RESPONSE: -1,
} as const;
export type ClientErrorCode = keyof typeof CLIENT_ERROR_CODES;

/**
 * Every code a call to this route may fail with: the contract's, the generic ones and the client's.
 * Distributive, so for a union of routes (an error of unknown origin) it is the union of all their codes.
 */
export type ApiErrorCode<R extends RouteId> = (R extends RouteId ? ErrorCodeOf<R> : never) | ClientErrorCode;

export interface FieldIssue {
  readonly path: string;
  readonly message: string;
}

export class ApiRequestError<R extends RouteId = RouteId> extends Error {
  override readonly name = 'ApiRequestError';
  readonly route: R;
  /** HTTP status; 0 when no answer arrived. */
  readonly status: number;
  readonly code: ApiErrorCode<R>;
  /** Only with VALIDATION_FAILED from a request body: which field and why. */
  readonly issues: readonly FieldIssue[];

  constructor(route: R, status: number, code: ApiErrorCode<R>, issues: readonly FieldIssue[] = []) {
    super(`${route} failed: ${status} ${code}`);
    this.route = route;
    this.status = status;
    this.code = code;
    this.issues = issues;
  }
}

export function isApiRequestError(error: unknown): error is ApiRequestError {
  return error instanceof ApiRequestError;
}

/** `{tenantId}` and friends in a contract path. */
type ParamNames<P extends string> = P extends `${string}{${infer Name}}${infer Rest}` ? Name | ParamNames<Rest> : never;
type PathOf<R extends RouteId> = (typeof routes)[R]['path'];

export type ParamsOf<R extends RouteId> = { readonly [K in ParamNames<PathOf<R>>]: string };

type ParamsOption<R extends RouteId> = [ParamNames<PathOf<R>>] extends [never] ? { params?: never } : { params: ParamsOf<R> };
type BodyOption<R extends RouteId> = [BodyOf<R>] extends [never] ? { body?: never } : { body: BodyOf<R> };

export type CallOptions<R extends RouteId> = ParamsOption<R> & BodyOption<R> & { signal?: AbortSignal };

/** Calls without params or body may omit the options. */
type CallArgs<R extends RouteId> = [ParamNames<PathOf<R>>] extends [never]
  ? [BodyOf<R>] extends [never]
    ? [options?: CallOptions<R>]
    : [options: CallOptions<R>]
  : [options: CallOptions<R>];

export type ApiCall = <R extends RouteId>(route: R, ...args: CallArgs<R>) => Promise<SuccessOf<R>>;

export interface ApiClientOptions {
  /** Origin of the API, without a trailing slash. */
  readonly baseUrl: string;
  /** The login's bearer token, or null when signed out (D-137). Asked on every call: tokens can be short-lived. */
  readonly getToken: () => Promise<string | null>;
  /** Called on any 401: the login is gone or expired. */
  readonly onUnauthorized?: () => void;
  /** Warn in the console when an answer does not match the contract (development only, D-136). */
  readonly checkContract?: boolean;
  readonly fetch?: typeof fetch;
}

/** Fills `{name}` placeholders. Every value is URL-encoded, so an id can never change the path. */
export function buildPath(template: string, params: Readonly<Record<string, string>> = {}): string {
  return template.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = params[name];
    if (value === undefined || value === '') throw new Error(`missing path parameter "${name}" for ${template}`);
    return encodeURIComponent(value);
  });
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text === '') return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

export function createApiClient(options: ApiClientOptions): ApiCall {
  const fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);

  return async function call<R extends RouteId>(id: R, ...[callOptions]: CallArgs<R>): Promise<SuccessOf<R>> {
    const route = routes[id];
    const opts = (callOptions ?? {}) as { params?: Record<string, string>; body?: unknown; signal?: AbortSignal };
    const url = options.baseUrl + buildPath(route.path, opts.params);

    const headers: Record<string, string> = { Accept: 'application/json' };
    const token = await options.getToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const init: RequestInit = { method: route.method, headers, cache: 'no-store' };
    if ('body' in route) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body ?? {});
    }
    if (opts.signal) init.signal = opts.signal;

    let response: Response;
    try {
      response = await fetchImpl(url, init);
    } catch (error) {
      if (isAbort(error)) throw error;
      throw new ApiRequestError(id, 0, 'NETWORK_ERROR');
    }

    const payload = await readJson(response);
    if (options.checkContract) {
      const problems = contractProblems(route, response.status, payload);
      if (problems.length > 0) console.warn(`[contract] ${route.method} ${route.path} -> ${response.status}`, problems);
    }

    if (response.ok) return payload as SuccessOf<R>;

    if (response.status === 401) options.onUnauthorized?.();
    const parsed = ApiError.safeParse(payload);
    if (!parsed.success) throw new ApiRequestError(id, response.status, 'UNEXPECTED_RESPONSE');
    throw new ApiRequestError(id, response.status, parsed.data.code as ApiErrorCode<R>, parsed.data.issues ?? []);
  };
}
