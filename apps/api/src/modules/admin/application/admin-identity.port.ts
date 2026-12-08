/**
 * Who is calling the admin API (D-111). The login provider (Clerk in production, a fake one in development)
 * lives behind this port; the rest of the API only sees our own users and memberships.
 *
 * The provider proves WHO the person is (its user id). WHICH shops they may act on is ours: the `memberships`
 * table, checked on every request (D-112).
 */
export interface VerifiedIdentity {
  /** The provider's user id, stored in users.auth_provider_id. */
  readonly authProviderId: string;
}

export interface AdminIdentityVerifier {
  /** Verifies the bearer token the admin frontend sends. Null when missing, expired or forged. */
  verify(token: string): Promise<VerifiedIdentity | null>;
}

export const ADMIN_IDENTITY = Symbol('ADMIN_IDENTITY');

export type AdminRole = 'OWNER' | 'STAFF';

/** A verified person acting on one shop, as the guard leaves it on the request. */
export interface AdminAccess {
  readonly userId: string;
  readonly tenantId: string;
  readonly role: AdminRole;
}

/** How a person appears in order history (schema: order_events.actor). */
export const adminActor = (userId: string): string => `user:${userId}`;
