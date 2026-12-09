import { describe, expect, it } from 'vitest';
import { authProviderFrom } from '../config';
import { safeNextPath } from './session';

describe('safeNextPath', () => {
  it('keeps a path of this app', () => {
    expect(safeNextPath('/shops/abc/printers?tab=qr')).toBe('/shops/abc/printers?tab=qr');
  });

  it.each([null, undefined, '', 'https://evil.example', '//evil.example/x', '/\\evil.example', 'javascript:alert(1)', 'shops/abc'])(
    'sends %s home, so a login link cannot redirect to another site',
    (next) => {
      expect(safeNextPath(next)).toBe('/');
    },
  );
});

describe('authProviderFrom', () => {
  it('defaults to the fake login while Clerk is not connected (D-137)', () => {
    expect(authProviderFrom(undefined)).toBe('fake');
  });

  it('refuses a provider that does not exist instead of starting without a login', () => {
    expect(() => authProviderFrom('clerk')).toThrow(/NEXT_PUBLIC_ADMIN_AUTH_PROVIDER/);
  });
});
