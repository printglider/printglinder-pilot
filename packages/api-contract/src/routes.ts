import { z } from 'zod';
import {
  AdminMeResponse,
  AdminOrderResponse,
  AgentCreateBody,
  AgentListResponse,
  AttentionResponse,
  LocationCreateBody,
  LocationListResponse,
  LocationPatchBody,
  LocationResponse,
  PairingCodeResponse,
  PriceListBody,
  PrinterDiscoveryBody,
  PrinterDiscoveryResponse,
  PrinterCreateBody,
  PrinterListResponse,
  PrinterPatchBody,
  PrinterQrResponse,
  PrinterResponse,
  ResolutionBody,
  ResolutionResponse,
  RevokeAgentResponse,
  ShopPatchBody,
  ShopResponse,
  TestPageBody,
  TestPageResponse,
} from './admin.ts';
import {
  CheckoutPrinterResponse,
  CreateOrderResponse,
  DocumentUploadBody,
  DocumentUploadResponse,
  IdempotencyKey,
  OrderResponse,
  PayBody,
  PayResponse,
  PrintOptionsBody,
} from './checkout.ts';
import { ApiError, apiError, GENERIC_ERROR_CODES, type ErrorStatus } from './errors.ts';

/**
 * Every HTTP route the checkout and the admin may call: method, path, who may call it, what goes in and what comes
 * out for each status, errors included (D-121, D-123). The API is checked against this table (D-124) and
 * openapi.json is generated from it (D-125).
 */

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH';
type CodeList = readonly [string, ...string[]];
export type ErrorCodes = { readonly [S in ErrorStatus]?: CodeList };

/**
 * Who may call a route, and what its guard answers when the caller may not (D-061, D-112, D-115):
 * - public: anyone; the signed QR in the path is the credential;
 * - order: the customer, `Authorization: Bearer <accessToken>` of that order;
 * - admin: a logged-in person (routes outside a shop);
 * - member: a member of the shop in the path, OWNER or STAFF;
 * - owner: the shop's OWNER only.
 */
export const ACCESS_ERRORS = {
  public: {},
  order: { 401: ['ORDER_TOKEN_REQUIRED'], 404: ['ORDER_NOT_FOUND'] },
  admin: { 401: ['ADMIN_TOKEN_REQUIRED', 'ADMIN_TOKEN_INVALID'], 403: ['NO_ACCOUNT'] },
  member: { 401: ['ADMIN_TOKEN_REQUIRED', 'ADMIN_TOKEN_INVALID'], 403: ['NO_ACCOUNT'], 404: ['TENANT_NOT_FOUND'] },
  owner: { 401: ['ADMIN_TOKEN_REQUIRED', 'ADMIN_TOKEN_INVALID'], 403: ['NO_ACCOUNT', 'OWNER_ONLY'], 404: ['TENANT_NOT_FOUND'] },
} as const satisfies Record<string, ErrorCodes>;
export type Access = keyof typeof ACCESS_ERRORS;

export interface RouteDefinition {
  readonly method: HttpMethod;
  /** OpenAPI style: /orders/{id}. */
  readonly path: string;
  readonly tag: 'checkout' | 'admin';
  readonly summary: string;
  readonly access: Access;
  /** Path parameters, by name. */
  readonly params?: Readonly<Record<string, z.ZodType>>;
  /** Required request headers, by name (besides Authorization, which `access` implies). */
  readonly headers?: Readonly<Record<string, z.ZodType>>;
  readonly body?: z.ZodType;
  readonly success: { readonly status: 200 | 201 | 202; readonly schema: z.ZodType };
  /** The route's own error codes per status. The ones its `access` implies are added (ACCESS_ERRORS). */
  readonly errors?: ErrorCodes;
}

/** Keeps the literal types of a route (its codes, its schemas) for the helper types below. */
function route<const R extends RouteDefinition>(definition: R): R {
  return definition;
}

/** Path parameters are written inline in openapi.json, so they use their own unnamed schemas. */
const PathUuid = () => z.uuid();
const TokenParam = { token: z.string().describe('The signed token printed in the QR (D-040).') };
const OrderParam = { id: PathUuid().describe('The order id, as returned by POST /q/{token}/orders.') };
const TenantParam = { tenantId: PathUuid().describe('The shop, one of GET /admin/me tenants.') };
const BAD_INPUT = ['VALIDATION_FAILED'] as const;

export const routes = {
  // ---------- checkout (docs/flujo.md, steps 1-12) ----------

  getCheckoutPrinter: route({
    method: 'GET',
    path: '/q/{token}',
    tag: 'checkout',
    summary: 'Printer page: shop, status, prices and limits (D-053)',
    access: 'public',
    params: TokenParam,
    success: { status: 200, schema: CheckoutPrinterResponse },
    errors: { 404: ['QR_INVALID', 'QR_REVOKED', 'PRINTER_UNAVAILABLE'] },
  }),
  createOrder: route({
    method: 'POST',
    path: '/q/{token}/orders',
    tag: 'checkout',
    summary: 'Start an order on the scanned printer. The access token is returned once (D-061)',
    access: 'public',
    params: TokenParam,
    success: { status: 201, schema: CreateOrderResponse },
    errors: { 404: ['QR_INVALID', 'QR_REVOKED', 'PRINTER_UNAVAILABLE'], 409: ['PRINTER_NOT_ACCEPTING_ORDERS'] },
  }),
  getOrder: route({
    method: 'GET',
    path: '/orders/{id}',
    tag: 'checkout',
    summary: 'The order. Poll every 1-2 s only while document.stage is PROCESSING (D-126)',
    access: 'order',
    params: OrderParam,
    success: { status: 200, schema: OrderResponse },
  }),
  requestDocumentUpload: route({
    method: 'POST',
    path: '/orders/{id}/document',
    tag: 'checkout',
    summary: 'A presigned form to upload the file straight to S3. Repeatable while DRAFT (D-081)',
    access: 'order',
    params: OrderParam,
    body: DocumentUploadBody,
    success: { status: 201, schema: DocumentUploadResponse },
    errors: {
      400: BAD_INPUT,
      409: ['CONCURRENT_UPDATE', 'INVALID_ORDER_TRANSITION'],
      422: ['UNSUPPORTED_FILE_TYPE', 'FILE_TOO_LARGE'],
    },
  }),
  completeDocumentUpload: route({
    method: 'POST',
    path: '/orders/{id}/document/complete',
    tag: 'checkout',
    summary: 'The upload finished: the doc-worker starts. Idempotent (D-081)',
    access: 'order',
    params: OrderParam,
    success: { status: 202, schema: OrderResponse },
    errors: {
      409: ['UPLOAD_NOT_REQUESTED', 'UPLOAD_NOT_FOUND', 'CONCURRENT_UPDATE', 'INVALID_ORDER_TRANSITION'],
      422: ['FILE_TOO_LARGE'],
    },
  }),
  setOrderOptions: route({
    method: 'PUT',
    path: '/orders/{id}/options',
    tag: 'checkout',
    summary: 'Choose the options and get the authoritative price, frozen for 15 min (D-031)',
    access: 'order',
    params: OrderParam,
    body: PrintOptionsBody,
    success: { status: 200, schema: OrderResponse },
    errors: {
      400: BAD_INPUT,
      409: ['CONCURRENT_UPDATE', 'INVALID_ORDER_TRANSITION'],
      422: ['INVALID_PRINT_OPTIONS', 'DOCUMENT_TOO_LARGE', 'PRICE_NOT_CONFIGURED'],
    },
  }),
  payOrder: route({
    method: 'POST',
    path: '/orders/{id}/payment',
    tag: 'checkout',
    summary: 'Pay = print: authorize the card and queue the order (D-093, D-100, D-102)',
    access: 'order',
    params: OrderParam,
    headers: { 'Idempotency-Key': IdempotencyKey.describe('One per payment attempt; the same one to retry after a 503 (D-100).') },
    body: PayBody,
    success: { status: 202, schema: PayResponse },
    errors: {
      400: ['VALIDATION_FAILED', 'IDEMPOTENCY_KEY_REQUIRED'],
      409: ['INVALID_ORDER_STATE', 'QUOTE_EXPIRED', 'PRINTER_NOT_ACCEPTING_ORDERS', 'PAYMENT_IN_PROGRESS', 'ORDER_CHANGED'],
      422: ['PAYMENT_DECLINED'],
      503: ['PAYMENT_PROVIDER_UNAVAILABLE'],
    },
  }),

  // ---------- admin (docs/decisiones/admin.md) ----------

  getAdminMe: route({
    method: 'GET',
    path: '/admin/me',
    tag: 'admin',
    summary: 'The logged-in person and the shops they can manage (D-112)',
    access: 'admin',
    success: { status: 200, schema: AdminMeResponse },
  }),
  getAttention: route({
    method: 'GET',
    path: '/admin/tenants/{tenantId}/attention',
    tag: 'admin',
    summary: 'What needs a person in this shop (D-114)',
    access: 'member',
    params: TenantParam,
    success: { status: 200, schema: AttentionResponse },
  }),
  getAdminOrder: route({
    method: 'GET',
    path: '/admin/tenants/{tenantId}/orders/{orderId}',
    tag: 'admin',
    summary: 'Order, payment, print attempts and history',
    access: 'member',
    params: { ...TenantParam, orderId: PathUuid() },
    success: { status: 200, schema: AdminOrderResponse },
    errors: { 400: BAD_INPUT, 404: ['ORDER_NOT_FOUND'] },
  }),
  resolveOrder: route({
    method: 'POST',
    path: '/admin/tenants/{tenantId}/orders/{orderId}/resolution',
    tag: 'admin',
    summary: 'Capture, void or reprint an order a person must decide (D-113)',
    access: 'member',
    params: { ...TenantParam, orderId: PathUuid() },
    body: ResolutionBody,
    success: { status: 202, schema: ResolutionResponse },
    errors: {
      400: BAD_INPUT,
      404: ['ORDER_NOT_FOUND'],
      409: ['INVALID_ORDER_STATE', 'NO_AUTHORIZED_PAYMENT', 'ALREADY_SETTLING', 'ORDER_CHANGED', 'PRINTER_NOT_ACCEPTING_ORDERS'],
    },
  }),
  getShop: route({
    method: 'GET',
    path: '/admin/tenants/{tenantId}',
    tag: 'admin',
    summary: 'The shop',
    access: 'member',
    params: TenantParam,
    success: { status: 200, schema: ShopResponse },
  }),
  updateShop: route({
    method: 'PATCH',
    path: '/admin/tenants/{tenantId}',
    tag: 'admin',
    summary: 'Change the name or the notification email (D-116)',
    access: 'owner',
    params: TenantParam,
    body: ShopPatchBody,
    success: { status: 200, schema: ShopResponse },
    errors: { 400: BAD_INPUT },
  }),
  listLocations: route({
    method: 'GET',
    path: '/admin/tenants/{tenantId}/locations',
    tag: 'admin',
    summary: 'Locations',
    access: 'member',
    params: TenantParam,
    success: { status: 200, schema: LocationListResponse },
  }),
  createLocation: route({
    method: 'POST',
    path: '/admin/tenants/{tenantId}/locations',
    tag: 'admin',
    summary: 'Add a location (D-116)',
    access: 'owner',
    params: TenantParam,
    body: LocationCreateBody,
    success: { status: 201, schema: LocationResponse },
    errors: { 400: BAD_INPUT },
  }),
  updateLocation: route({
    method: 'PATCH',
    path: '/admin/tenants/{tenantId}/locations/{locationId}',
    tag: 'admin',
    summary: 'Change a location (D-116)',
    access: 'owner',
    params: { ...TenantParam, locationId: PathUuid() },
    body: LocationPatchBody,
    success: { status: 200, schema: LocationResponse },
    errors: { 400: BAD_INPUT, 404: ['LOCATION_NOT_FOUND'] },
  }),
  listPrinters: route({
    method: 'GET',
    path: '/admin/tenants/{tenantId}/printers',
    tag: 'admin',
    summary: 'Printers, with status, connector and prices',
    access: 'member',
    params: TenantParam,
    success: { status: 200, schema: PrinterListResponse },
  }),
  getPrinter: route({
    method: 'GET',
    path: '/admin/tenants/{tenantId}/printers/{printerId}',
    tag: 'admin',
    summary: 'One printer',
    access: 'member',
    params: { ...TenantParam, printerId: PathUuid() },
    success: { status: 200, schema: PrinterResponse },
    errors: { 400: BAD_INPUT, 404: ['PRINTER_NOT_FOUND'] },
  }),
  createPrinter: route({
    method: 'POST',
    path: '/admin/tenants/{tenantId}/printers',
    tag: 'admin',
    summary: 'Add a printer, linked to a device or not yet; a linked one reaches its connector in config.sync (D-117, D-131)',
    access: 'owner',
    params: TenantParam,
    body: PrinterCreateBody,
    success: { status: 201, schema: PrinterResponse },
    errors: {
      400: BAD_INPUT,
      409: ['DEVICE_ALREADY_LINKED'],
      422: ['LOCATION_NOT_FOUND', 'AGENT_NOT_FOUND', 'AGENT_REVOKED', 'AGENT_IN_OTHER_LOCATION'],
    },
  }),
  updatePrinter: route({
    method: 'PATCH',
    path: '/admin/tenants/{tenantId}/printers/{printerId}',
    tag: 'admin',
    summary: 'Change a printer: link it to a discovered device, unlink it, or retire it with enabled: false (D-117, D-134)',
    access: 'owner',
    params: { ...TenantParam, printerId: PathUuid() },
    body: PrinterPatchBody,
    success: { status: 200, schema: PrinterResponse },
    errors: {
      400: BAD_INPUT,
      404: ['PRINTER_NOT_FOUND'],
      409: ['PRINTER_HAS_OPEN_JOBS', 'DEVICE_ALREADY_LINKED'],
      422: ['LOCATION_NOT_FOUND', 'AGENT_NOT_FOUND', 'AGENT_REVOKED', 'AGENT_IN_OTHER_LOCATION'],
    },
  }),
  setPrinterPrices: route({
    method: 'PUT',
    path: '/admin/tenants/{tenantId}/printers/{printerId}/prices',
    tag: 'admin',
    summary: 'Replace the whole price list and the minimum order (D-120)',
    access: 'owner',
    params: { ...TenantParam, printerId: PathUuid() },
    body: PriceListBody,
    success: { status: 200, schema: PrinterResponse },
    errors: { 400: BAD_INPUT, 404: ['PRINTER_NOT_FOUND'] },
  }),
  getPrinterQr: route({
    method: 'GET',
    path: '/admin/tenants/{tenantId}/printers/{printerId}/qr',
    tag: 'admin',
    summary: 'The URL to draw in the sticker QR; the same one until reissued (D-119)',
    access: 'member',
    params: { ...TenantParam, printerId: PathUuid() },
    success: { status: 200, schema: PrinterQrResponse },
    errors: { 400: BAD_INPUT, 404: ['PRINTER_NOT_FOUND'] },
  }),
  reissuePrinterQr: route({
    method: 'POST',
    path: '/admin/tenants/{tenantId}/printers/{printerId}/qr/reissue',
    tag: 'admin',
    summary: 'A new QR: every sticker printed so far answers QR_REVOKED (D-119)',
    access: 'owner',
    params: { ...TenantParam, printerId: PathUuid() },
    success: { status: 200, schema: PrinterQrResponse },
    errors: { 400: BAD_INPUT, 404: ['PRINTER_NOT_FOUND'], 409: ['QR_VERSION_EXHAUSTED'] },
  }),
  printTestPage: route({
    method: 'POST',
    path: '/admin/tenants/{tenantId}/printers/{printerId}/test-page',
    tag: 'admin',
    summary: 'Print a free test page through the connector; it needs what a customer order needs (D-149)',
    access: 'member',
    params: { ...TenantParam, printerId: PathUuid() },
    body: TestPageBody,
    success: { status: 202, schema: TestPageResponse },
    errors: { 400: BAD_INPUT, 404: ['PRINTER_NOT_FOUND'], 409: ['PRINTER_NOT_ACCEPTING_ORDERS'], 422: ['PRICE_NOT_CONFIGURED'] },
  }),
  listAgents: route({
    method: 'GET',
    path: '/admin/tenants/{tenantId}/agents',
    tag: 'admin',
    summary: 'Connectors and their status',
    access: 'member',
    params: TenantParam,
    success: { status: 200, schema: AgentListResponse },
  }),
  createAgent: route({
    method: 'POST',
    path: '/admin/tenants/{tenantId}/agents',
    tag: 'admin',
    summary: 'Add a connector to a location; its pairing code is shown once (D-118)',
    access: 'owner',
    params: TenantParam,
    body: AgentCreateBody,
    success: { status: 201, schema: PairingCodeResponse },
    errors: { 400: BAD_INPUT, 422: ['LOCATION_NOT_FOUND'] },
  }),
  newAgentPairingCode: route({
    method: 'POST',
    path: '/admin/tenants/{tenantId}/agents/{agentId}/pairing-code',
    tag: 'admin',
    summary: 'A new pairing code (e.g. a new PC): the installed connector stops working now (D-118)',
    access: 'owner',
    params: { ...TenantParam, agentId: PathUuid() },
    success: { status: 201, schema: PairingCodeResponse },
    errors: { 400: BAD_INPUT, 404: ['AGENT_NOT_FOUND'], 409: ['AGENT_REVOKED'] },
  }),
  requestPrinterDiscovery: route({
    method: 'POST',
    path: '/admin/tenants/{tenantId}/agents/{agentId}/discovery',
    tag: 'admin',
    summary: 'Ask the connector which printers it sees on its LAN. A search still running is returned as it is (D-132)',
    access: 'owner',
    params: { ...TenantParam, agentId: PathUuid() },
    body: PrinterDiscoveryBody,
    success: { status: 202, schema: PrinterDiscoveryResponse },
    errors: { 400: BAD_INPUT, 404: ['AGENT_NOT_FOUND'], 409: ['AGENT_OFFLINE', 'AGENT_REVOKED'] },
  }),
  getPrinterDiscovery: route({
    method: 'GET',
    path: '/admin/tenants/{tenantId}/agents/{agentId}/discovery',
    tag: 'admin',
    summary: "The connector's last printer search and what it found. Poll every 2 s while PENDING (D-132)",
    access: 'member',
    params: { ...TenantParam, agentId: PathUuid() },
    success: { status: 200, schema: PrinterDiscoveryResponse },
    errors: { 400: BAD_INPUT, 404: ['AGENT_NOT_FOUND', 'DISCOVERY_NOT_FOUND'] },
  }),
  revokeAgent: route({
    method: 'POST',
    path: '/admin/tenants/{tenantId}/agents/{agentId}/revoke',
    tag: 'admin',
    summary: 'Revoke a connector for good; its unfinished jobs go to a person. Safe to repeat (D-118)',
    access: 'owner',
    params: { ...TenantParam, agentId: PathUuid() },
    success: { status: 200, schema: RevokeAgentResponse },
    errors: { 400: BAD_INPUT, 404: ['AGENT_NOT_FOUND'] },
  }),
} as const satisfies Record<string, RouteDefinition>;

export type RouteId = keyof typeof routes;

// ---------- types for the frontends ----------

type CodesOf<M> = { [S in keyof M]: M[S] extends readonly (infer C)[] ? C : never }[keyof M];
type RouteOf<R extends RouteId> = (typeof routes)[R];

/** The body to send: input type, so fields with a default are optional. */
export type BodyOf<R extends RouteId> = RouteOf<R> extends { body: infer B extends z.ZodType } ? z.input<B> : never;

/** What a successful call returns. */
export type SuccessOf<R extends RouteId> = z.output<RouteOf<R>['success']['schema']>;

/** Every `code` this route may answer with: `switch (error.code)` can be exhaustive. */
export type ErrorCodeOf<R extends RouteId> =
  | CodesOf<(typeof ACCESS_ERRORS)[RouteOf<R>['access']]>
  | (RouteOf<R> extends { errors: infer E } ? CodesOf<E> : never)
  | keyof typeof GENERIC_ERROR_CODES;

// ---------- runtime helpers ----------

/** The route's error codes per status: its own, plus those of its access. In a stable order. */
export function errorCodes(route: RouteDefinition): ReadonlyMap<ErrorStatus, readonly string[]> {
  const merged = new Map<ErrorStatus, string[]>();
  const add = (codes: ErrorCodes) => {
    for (const [status, list] of Object.entries(codes) as [string, CodeList][]) {
      const key = Number(status) as ErrorStatus;
      const current = merged.get(key) ?? [];
      merged.set(key, [...current, ...list.filter((code) => !current.includes(code))]);
    }
  };
  add(ACCESS_ERRORS[route.access]);
  if (route.errors) add(route.errors);
  return new Map([...merged.entries()].sort(([a], [b]) => a - b));
}

/** The schema of the body this route answers with this status; null when the contract does not allow the status. */
export function responseSchema(route: RouteDefinition, status: number): z.ZodType | null {
  if (status === route.success.status) return route.success.schema;
  if (status === GENERIC_ERROR_CODES.INTERNAL_ERROR) return apiError(['INTERNAL_ERROR']);
  const codes = errorCodes(route).get(status as ErrorStatus);
  return codes ? apiError(codes as CodeList) : null;
}

/**
 * Checks one response against the contract (D-124). Empty when it complies; otherwise, what is wrong.
 * The API's e2e tests run it on every response; a frontend can run it on its mocks.
 */
export function contractProblems(route: RouteDefinition, status: number, body: unknown): string[] {
  const schema = responseSchema(route, status);
  if (!schema) return [`status ${status} is not in the contract of ${route.method} ${route.path}`];
  const parsed = schema.safeParse(body);
  if (parsed.success) return [];
  return parsed.error.issues.map((issue) => `${issue.path.join('.') || '(body)'}: ${issue.message}`);
}

/**
 * Checks a response that no route produced (D-124): Express or Nest answered before any route ran (malformed JSON,
 * a body too large, an unknown route). Only the generic errors may come out that way.
 */
export function unroutedProblems(status: number, body: unknown): string[] {
  const parsed = ApiError.safeParse(body);
  if (!parsed.success) return parsed.error.issues.map((issue) => `${issue.path.join('.') || '(body)'}: ${issue.message}`);
  const code = parsed.data.code;
  const expected = code in GENERIC_ERROR_CODES ? GENERIC_ERROR_CODES[code as keyof typeof GENERIC_ERROR_CODES] : undefined;
  return expected === status ? [] : [`${status} ${code} is not one of the generic errors (GENERIC_ERROR_CODES)`];
}
