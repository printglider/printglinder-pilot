import type { AdminIdentityVerifier, VerifiedIdentity } from '../application/admin-identity.port.js';

/** Prefix of a fake admin token: `fake-admin:<auth_provider_id>`. */
export const FAKE_ADMIN_TOKEN_PREFIX = 'fake-admin:';

/** The token the admin frontend sends in development for the user with this auth_provider_id. */
export const fakeAdminToken = (authProviderId: string): string => `${FAKE_ADMIN_TOKEN_PREFIX}${authProviderId}`;

/**
 * Login provider for development and tests (D-111): the token names the user, nothing is verified.
 * env.ts refuses it in production; Clerk replaces it before deploying (docs/antes-de-produccion.md).
 */
export class FakeAdminIdentity implements AdminIdentityVerifier {
  async verify(token: string): Promise<VerifiedIdentity | null> {
    if (!token.startsWith(FAKE_ADMIN_TOKEN_PREFIX)) return null;
    const authProviderId = token.slice(FAKE_ADMIN_TOKEN_PREFIX.length);
    return /^[\w-]{1,200}$/.test(authProviderId) ? { authProviderId } : null;
  }
}
