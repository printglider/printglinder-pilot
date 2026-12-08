import { describe, expect, it } from 'vitest';
import {
  LocationCreateBody,
  LocationPatchBody,
  PriceListBody,
  PrinterCreateBody,
  PrinterDiscoveryBody,
  PrinterPatchBody,
  ShopPatchBody,
} from './admin.ts';
import type { OrderResponse } from './checkout.ts';
import { contractProblems, errorCodes, routes, unroutedProblems, type ErrorCodeOf, type RouteDefinition, type SuccessOf } from './routes.ts';

const ORDER_ID = '01930000-0000-7000-8000-000000000001';

const order: OrderResponse = {
  id: ORDER_ID,
  shortCode: 'K7Q3XM',
  status: 'QUOTED',
  printer: { id: '01930000-0000-7000-8000-0000000000a1', name: 'Front desk' },
  document: { filename: 'cv.pdf', stage: 'CLEAN', pageCount: 2, rejectReason: null, previews: [{ page: 1, url: 'http://localhost:9000/p1.png' }] },
  options: { paperSize: 'LETTER', colorMode: 'BW', duplex: false, copies: 1 },
  quote: {
    impressions: 2,
    unitPriceCents: 15,
    printSubtotalCents: 30,
    minimumAdjustmentCents: 70,
    subtotalCents: 100,
    taxCents: 7,
    totalCents: 107,
    expiresAt: '2026-12-08T15:15:00.000Z',
  },
  payment: null,
};

describe('contract checks (D-124)', () => {
  it('accepts a response that matches its route and status', () => {
    expect(contractProblems(routes.getOrder, 200, order)).toEqual([]);
  });

  it('rejects a field the contract does not list: the platform fee must never reach the customer (D-066)', () => {
    const problems = contractProblems(routes.getOrder, 200, { ...order, platformFeeCents: 5 });
    expect(problems.join()).toMatch(/platformFeeCents/);
  });

  it('rejects a date that is not an ISO string, as a Date serialized by hand would be', () => {
    const problems = contractProblems(routes.getOrder, 200, { ...order, quote: { ...order.quote, expiresAt: 'Tue Dec 08 2026' } });
    expect(problems.join()).toMatch(/quote\.expiresAt/);
  });

  it('rejects a status the route does not declare', () => {
    expect(contractProblems(routes.getOrder, 422, { code: 'PRICE_NOT_CONFIGURED' })).toEqual([
      'status 422 is not in the contract of GET /orders/{id}',
    ]);
  });

  it('rejects an error code the route does not declare for that status', () => {
    expect(contractProblems(routes.setOrderOptions, 409, { code: 'CONCURRENT_UPDATE' })).toEqual([]);
    expect(contractProblems(routes.setOrderOptions, 409, { code: 'PAYMENT_IN_PROGRESS' })).not.toEqual([]);
  });

  it('adds the errors of the route access: OWNER_ONLY only on owner routes', () => {
    expect(contractProblems(routes.updateShop, 403, { code: 'OWNER_ONLY' })).toEqual([]);
    expect(contractProblems(routes.getShop, 403, { code: 'OWNER_ONLY' })).not.toEqual([]);
    expect(contractProblems(routes.getShop, 404, { code: 'TENANT_NOT_FOUND' })).toEqual([]);
    expect(contractProblems(routes.getOrder, 401, { code: 'ORDER_TOKEN_REQUIRED' })).toEqual([]);
  });

  it('accepts INTERNAL_ERROR on any route, and the extra fields of an error', () => {
    expect(contractProblems(routes.getAdminMe, 500, { code: 'INTERNAL_ERROR' })).toEqual([]);
    expect(contractProblems(routes.payOrder, 422, { code: 'PAYMENT_DECLINED', declineCode: 'CARD_DECLINED' })).toEqual([]);
    expect(contractProblems(routes.payOrder, 400, { code: 'VALIDATION_FAILED', issues: [{ path: 'sourceToken', message: 'Required' }] })).toEqual([]);
  });

  it('merges the codes of a status without repeating them', () => {
    const route: RouteDefinition = { ...routes.getAdminOrder, errors: { 404: ['ORDER_NOT_FOUND', 'TENANT_NOT_FOUND'] } };
    expect(errorCodes(route).get(404)).toEqual(['TENANT_NOT_FOUND', 'ORDER_NOT_FOUND']);
    expect([...errorCodes(routes.payOrder).keys()]).toEqual([400, 401, 404, 409, 422, 503]);
  });

  it('accepts only the generic errors, with their status, when no route answered', () => {
    expect(unroutedProblems(404, { code: 'NOT_FOUND', message: 'Cannot GET /x' })).toEqual([]);
    expect(unroutedProblems(400, { code: 'VALIDATION_FAILED', message: 'Unexpected end of JSON input' })).toEqual([]);
    expect(unroutedProblems(413, { code: 'PAYLOAD_TOO_LARGE' })).toEqual([]);
    expect(unroutedProblems(500, { code: 'INTERNAL_ERROR' })).toEqual([]);
    expect(unroutedProblems(404, { code: 'VALIDATION_FAILED' })).not.toEqual([]);
    expect(unroutedProblems(404, { code: 'ORDER_NOT_FOUND' })).not.toEqual([]);
    expect(unroutedProblems(404, { statusCode: 404, message: 'Not Found' }).join()).toMatch(/code/);
  });
});

describe('routes', () => {
  it('declare exactly the {parameters} of their path', () => {
    for (const [id, route] of Object.entries(routes) as [string, RouteDefinition][]) {
      const inPath = [...route.path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
      expect(Object.keys(route.params ?? {}).sort(), id).toEqual(inPath);
    }
  });

  it('use each method and path once', () => {
    const keys = (Object.values(routes) as RouteDefinition[]).map((r) => `${r.method} ${r.path}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('give the frontends exact types for codes and responses', () => {
    const code: ErrorCodeOf<'payOrder'> = 'PAYMENT_DECLINED';
    // @ts-expect-error a code payOrder never sends
    const wrong: ErrorCodeOf<'payOrder'> = 'OWNER_ONLY';
    const paid: SuccessOf<'payOrder'>['payment']['status'] = 'AUTHORIZED';
    expect([code, wrong, paid]).toHaveLength(3);
  });
});

describe('request bodies (moved from the API, D-121)', () => {
  it('are strict: an unknown field is rejected (mass assignment, D-067)', () => {
    expect(ShopPatchBody.safeParse({ name: 'X', feeBps: 0 }).success).toBe(false);
  });

  it('refuse an empty PATCH', () => {
    expect(ShopPatchBody.safeParse({}).success).toBe(false);
    expect(LocationPatchBody.safeParse({}).success).toBe(false);
  });

  it('apply the defaults the admin may leave out', () => {
    const location = LocationCreateBody.parse({ name: 'Wynwood', address: '1 NW', city: 'Miami', state: 'FL', zip: '33127', county: 'Miami-Dade' });
    expect(location.timezone).toBe('America/New_York');
    const printer = PrinterCreateBody.parse({ locationId: ORDER_ID, name: 'Front', vendor: 'KYOCERA', ippUri: 'ipp://10.0.0.5/ipp/print' });
    expect(printer).toMatchObject({ agentId: null, model: null, enabled: true });
  });

  it('a printer can be created without a device, and linked later (D-131, D-134)', () => {
    const unlinked = PrinterCreateBody.parse({ locationId: ORDER_ID, name: 'Printer 1', vendor: 'OTHER' });
    expect(unlinked).toMatchObject({ agentId: null, ippUri: null, deviceUuid: null });
    const device = '4509a320-00a0-008f-00b6-002507510eca';
    expect(PrinterPatchBody.safeParse({ agentId: ORDER_ID, ippUri: 'ipp://10.0.0.5/ipp/print', deviceUuid: device }).success).toBe(true);
    expect(PrinterPatchBody.safeParse({ ippUri: null }).success).toBe(true);
    expect(PrinterPatchBody.safeParse({ deviceUuid: null }).success).toBe(true);
  });

  it('a device uuid travels with the address it was found at', () => {
    const device = '4509a320-00a0-008f-00b6-002507510eca';
    expect(PrinterPatchBody.safeParse({ deviceUuid: device }).success).toBe(false);
    expect(PrinterPatchBody.safeParse({ ippUri: null, deviceUuid: device }).success).toBe(false);
    expect(PrinterCreateBody.safeParse({ locationId: ORDER_ID, name: 'P', vendor: 'OTHER', deviceUuid: device }).success).toBe(false);
    expect(PrinterPatchBody.safeParse({ ippUri: 'ipp://10.0.0.5/ipp/print', deviceUuid: `urn:uuid:${device}` }).success).toBe(false);
  });

  it('a discovery may name addresses to probe, and nothing else', () => {
    expect(PrinterDiscoveryBody.parse({})).toEqual({ probe: [] });
    const ok = ['192.168.1.80', ' printer.local ', 'printer-2.shop.lan:631', '[fe80::1]:631', 'ipp://192.168.1.80/ipp/print', 'ipps://kyocera.local:443/ipp'];
    expect(PrinterDiscoveryBody.parse({ probe: ok }).probe[1]).toBe('printer.local');
    for (const bad of ['', 'http://192.168.1.80', '192.168.1.80/admin', 'printer; rm -rf /', '-printer', 'ipp://']) {
      expect(PrinterDiscoveryBody.safeParse({ probe: [bad] }).success, bad).toBe(false);
    }
    expect(PrinterDiscoveryBody.safeParse({ probe: Array.from({ length: 11 }, (_, i) => `10.0.0.${i}`) }).success).toBe(false);
    expect(PrinterDiscoveryBody.safeParse({ probe: [], timeout: 5 }).success).toBe(false);
  });

  it('use the bounds of @selfprint/domain (D-120)', () => {
    const price = (perImpressionCents: number) =>
      PriceListBody.safeParse({ minimumOrderCents: 0, prices: [{ paperSize: 'LETTER', colorMode: 'BW', perImpressionCents }] }).success;
    expect(price(1)).toBe(true);
    expect(price(0)).toBe(false);
    expect(price(1001)).toBe(false);
  });
});
