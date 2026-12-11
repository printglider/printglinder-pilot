import { describe, expect, it, vi } from 'vitest';
import { contractHasDelete, pendingDelete } from './pending-delete';

const TENANT = '01930000-0000-7000-8000-0000000000aa';
const PRINTER = '01930000-0000-7000-8000-0000000000ac';
const LOCATION = '01930000-0000-7000-8000-0000000000ab';

function answer(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body), { status });
}

function deletePrinter(response: Response | Error, token: string | null = 'fake-admin:dev_owner') {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => {
    if (response instanceof Error) throw response;
    return response;
  });
  const onUnauthorized = vi.fn();
  const result = pendingDelete(
    'printer',
    { tenantId: TENANT, printerId: PRINTER },
    { baseUrl: 'http://api.test', getToken: async () => token, onUnauthorized, fetch },
  );
  return { result, fetch, onUnauthorized };
}

describe('pendingDelete', () => {
  it('sends DELETE to the route asked to the tech lead, with the bearer token', async () => {
    const { result, fetch } = deletePrinter(answer(204));
    expect(await result).toEqual({ outcome: 'deleted' });
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(String(url)).toBe(`http://api.test/admin/tenants/${TENANT}/printers/${PRINTER}`);
    expect(init?.method).toBe('DELETE');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer fake-admin:dev_owner');
  });

  it('builds the location path, encoded like every other call', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => answer(204));
    await pendingDelete('location', { tenantId: TENANT, locationId: `${LOCATION}/../x` }, { baseUrl: 'http://api.test', getToken: async () => null, fetch });
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(String(url)).toBe(`http://api.test/admin/tenants/${TENANT}/locations/${LOCATION}%2F..%2Fx`);
    expect(new Headers(init?.headers).has('authorization')).toBe(false);
  });

  it("reads a missing route as not available yet: the core's 404 NOT_FOUND, or 405", async () => {
    expect(await deletePrinter(answer(404, { code: 'NOT_FOUND', message: 'Cannot DELETE' })).result).toEqual({ outcome: 'not-available-yet' });
    expect(await deletePrinter(answer(405)).result).toEqual({ outcome: 'not-available-yet' });
  });

  it("refuses a 404 without the core's code: it may not come from the core (D-156)", async () => {
    expect(await deletePrinter(answer(404, '<html>Not found</html>')).result).toEqual({ outcome: 'refused', status: 404, code: null });
    expect(await deletePrinter(answer(404)).result).toEqual({ outcome: 'refused', status: 404, code: null });
  });

  it("reads the route's own 404 as already gone, not as a missing route", async () => {
    expect(await deletePrinter(answer(404, { code: 'PRINTER_NOT_FOUND', message: 'x' })).result).toEqual({ outcome: 'already-gone' });
    // Another kind's code is not this one being gone.
    expect(await deletePrinter(answer(404, { code: 'TENANT_NOT_FOUND', message: 'x' })).result).toEqual({ outcome: 'refused', status: 404, code: 'TENANT_NOT_FOUND' });
  });

  it('passes on any refusal with its status and code', async () => {
    expect(await deletePrinter(answer(409, { code: 'PRINTER_HAS_OPEN_ORDERS', message: 'x' })).result).toEqual({
      outcome: 'refused',
      status: 409,
      code: 'PRINTER_HAS_OPEN_ORDERS',
    });
    expect(await deletePrinter(answer(403, { code: 'OWNER_ONLY', message: 'x' })).result).toEqual({ outcome: 'refused', status: 403, code: 'OWNER_ONLY' });
    expect(await deletePrinter(answer(500, 'oops')).result).toEqual({ outcome: 'refused', status: 500, code: null });
  });

  it('signs out on a 401, as the API client does, and only then', async () => {
    const expired = deletePrinter(answer(401));
    expect(await expired.result).toEqual({ outcome: 'refused', status: 401, code: null });
    expect(expired.onUnauthorized).toHaveBeenCalledOnce();
    const forbidden = deletePrinter(answer(403, { code: 'FORBIDDEN', message: 'x' }));
    await forbidden.result;
    expect(forbidden.onUnauthorized).not.toHaveBeenCalled();
  });

  it('says status 0 when no answer arrived', async () => {
    expect(await deletePrinter(new TypeError('Failed to fetch')).result).toEqual({ outcome: 'refused', status: 0, code: null });
  });
});

describe('contractHasDelete', () => {
  it('is false today: when the tech lead adds a delete to the contract, move it to api() and out of pending-delete.ts', () => {
    expect(contractHasDelete('location')).toBe(false);
    expect(contractHasDelete('printer')).toBe(false);
  });

  it('finds the route whatever its parameters are called, and only as a DELETE', () => {
    const table = {
      getPrinter: { method: 'GET', path: '/admin/tenants/{tenantId}/printers/{printerId}' },
      deletePrinter: { method: 'DELETE', path: '/admin/tenants/{tenant}/printers/{id}' },
    };
    expect(contractHasDelete('printer', table)).toBe(true);
    expect(contractHasDelete('location', table)).toBe(false);
    expect(contractHasDelete('printer', { getPrinter: table.getPrinter })).toBe(false);
  });
});
