import { describe, expect, it, vi } from 'vitest';
import { ApiRequestError, buildPath, createApiClient } from './client';

const TENANT = '01930000-0000-7000-8000-0000000000aa';
const PRINTER = '01930000-0000-7000-8000-0000000000ac';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function setup(response: Response | (() => Promise<Response>), token: string | null = 'fake-admin:dev_owner') {
  const fetch = vi.fn<typeof globalThis.fetch>(typeof response === 'function' ? response : async () => response);
  const onUnauthorized = vi.fn();
  const api = createApiClient({ baseUrl: 'http://api.test', getToken: async () => token, onUnauthorized, fetch });
  return { api, fetch, onUnauthorized };
}

function requestOf(fetch: ReturnType<typeof setup>['fetch']) {
  const [url, init] = fetch.mock.calls[0] ?? [];
  return { url: String(url), init: init ?? {}, headers: new Headers(init?.headers) };
}

describe('buildPath', () => {
  it('fills and encodes every parameter, so an id cannot change the path', () => {
    expect(buildPath('/admin/tenants/{tenantId}/printers/{printerId}', { tenantId: 'a/b', printerId: '../x?y' })).toBe(
      '/admin/tenants/a%2Fb/printers/..%2Fx%3Fy',
    );
  });

  it('refuses a missing parameter instead of calling a wrong path', () => {
    expect(() => buildPath('/admin/tenants/{tenantId}', {})).toThrow(/tenantId/);
    expect(() => buildPath('/admin/tenants/{tenantId}', { tenantId: '' })).toThrow(/tenantId/);
  });
});

describe('createApiClient', () => {
  it('calls the method and path of the contract, with the bearer token', async () => {
    const { api, fetch } = setup(jsonResponse(200, { printerId: PRINTER }));
    await api('getPrinterQr', { params: { tenantId: TENANT, printerId: PRINTER } });

    const { url, init, headers } = requestOf(fetch);
    expect(url).toBe(`http://api.test/admin/tenants/${TENANT}/printers/${PRINTER}/qr`);
    expect(init.method).toBe('GET');
    expect(headers.get('Authorization')).toBe('Bearer fake-admin:dev_owner');
    expect(init.body).toBeUndefined();
  });

  it('sends the body as JSON on routes that have one', async () => {
    const { api, fetch } = setup(jsonResponse(200, {}));
    await api('updatePrinter', { params: { tenantId: TENANT, printerId: PRINTER }, body: { ippUri: null } });

    const { init, headers } = requestOf(fetch);
    expect(init.method).toBe('PATCH');
    expect(headers.get('Content-Type')).toBe('application/json');
    expect(init.body).toBe('{"ippUri":null}');
  });

  it('sends an empty object to a route whose body is all optional, which the API requires', async () => {
    const { api, fetch } = setup(jsonResponse(202, {}));
    await api('requestPrinterDiscovery', { params: { tenantId: TENANT, agentId: PRINTER }, body: {} });
    expect(requestOf(fetch).init.body).toBe('{}');
  });

  it('sends no body to a POST without one (reissue, new code, revoke)', async () => {
    const { api, fetch } = setup(jsonResponse(200, {}));
    await api('reissuePrinterQr', { params: { tenantId: TENANT, printerId: PRINTER } });
    const { init, headers } = requestOf(fetch);
    expect(init.method).toBe('POST');
    expect(init.body).toBeUndefined();
    expect(headers.has('Content-Type')).toBe(false);
  });

  it('sends no Authorization header when signed out', async () => {
    const { api, fetch } = setup(jsonResponse(200, {}), null);
    await api('getAdminMe');
    expect(requestOf(fetch).headers.has('Authorization')).toBe(false);
  });

  it('returns the body of a success', async () => {
    const me = { user: { id: TENANT, email: 'owner@selfprint.dev' }, tenants: [] };
    const { api } = setup(jsonResponse(200, me));
    await expect(api('getAdminMe')).resolves.toEqual(me);
  });

  it('throws the code of the error body, with its status and issues', async () => {
    const { api } = setup(
      jsonResponse(400, { code: 'VALIDATION_FAILED', message: 'not for people', issues: [{ path: 'name', message: 'Too small' }] }),
    );
    const error = await api('updateShop', { params: { tenantId: TENANT }, body: { name: '' } }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({ route: 'updateShop', status: 400, code: 'VALIDATION_FAILED', issues: [{ path: 'name', message: 'Too small' }] });
  });

  it('signs out on a 401: the login is gone', async () => {
    const { api, onUnauthorized } = setup(jsonResponse(401, { code: 'ADMIN_TOKEN_INVALID' }));
    await expect(api('getAdminMe')).rejects.toMatchObject({ status: 401, code: 'ADMIN_TOKEN_INVALID' });
    expect(onUnauthorized).toHaveBeenCalledOnce();
  });

  it('does not sign out on a 403 or a 404', async () => {
    const { api, onUnauthorized } = setup(jsonResponse(403, { code: 'OWNER_ONLY' }));
    await expect(api('getAdminMe')).rejects.toMatchObject({ code: 'OWNER_ONLY' });
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('turns an answer without the error shape into UNEXPECTED_RESPONSE', async () => {
    const { api } = setup(new Response('<html>Bad gateway</html>', { status: 502 }));
    await expect(api('getAdminMe')).rejects.toMatchObject({ status: 502, code: 'UNEXPECTED_RESPONSE' });
  });

  it('turns a request that never got an answer into NETWORK_ERROR', async () => {
    const { api } = setup(() => Promise.reject(new TypeError('Failed to fetch')));
    await expect(api('getAdminMe')).rejects.toMatchObject({ status: 0, code: 'NETWORK_ERROR' });
  });

  it('lets a cancelled request stay a cancellation (TanStack Query cancels on unmount)', async () => {
    const abort = new DOMException('aborted', 'AbortError');
    const { api } = setup(() => Promise.reject(abort));
    await expect(api('getAdminMe')).rejects.toBe(abort);
  });

  it('warns in development when an answer breaks the contract', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetch = vi.fn<typeof globalThis.fetch>(async () => jsonResponse(200, { user: { id: 'x' }, tenants: [], extra: 1 }));
    const api = createApiClient({ baseUrl: 'http://api.test', getToken: async () => null, fetch, checkContract: true });

    await api('getAdminMe');
    expect(warn).toHaveBeenCalledOnce();
    expect(String(warn.mock.calls[0]?.[0])).toContain('GET /admin/me -> 200');
    warn.mockRestore();
  });
});
