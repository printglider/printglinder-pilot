import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * The customer has no account: whoever holds this token can see and act on the order (D-061).
 *
 * Format: base64url( orderId 16 bytes | tenantId 16 bytes | secret 16 bytes ) -> 64 characters.
 *   - orderId + tenantId let the API open the right tenant scope (RLS) without a cross-tenant lookup.
 *   - secret (128 random bits) is what makes it unguessable.
 * The database keeps only SHA-256(token). The ids inside are NOT trusted until the hash matches.
 */
const TOKEN_BYTES = 48;

export interface OrderAccessClaims {
  readonly orderId: string;
  readonly tenantId: string;
}

export function issueOrderAccessToken(claims: OrderAccessClaims): { token: string; hash: string } {
  const buf = Buffer.concat([uuidToBytes(claims.orderId), uuidToBytes(claims.tenantId), randomBytes(16)]);
  const token = buf.toString('base64url');
  return { token, hash: hashOrderAccessToken(token) };
}

/** Reads the ids out of a token. Returns null if it is not well-formed. Does NOT authenticate. */
export function parseOrderAccessToken(token: string): OrderAccessClaims | null {
  if (!/^[A-Za-z0-9_-]{64}$/.test(token)) return null;
  const buf = Buffer.from(token, 'base64url');
  if (buf.length !== TOKEN_BYTES || buf.toString('base64url') !== token) return null;
  return { orderId: bytesToUuid(buf.subarray(0, 16)), tenantId: bytesToUuid(buf.subarray(16, 32)) };
}

export function hashOrderAccessToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Constant-time comparison of the presented token against the stored hash. */
export function matchesOrderAccessHash(token: string, storedHash: string): boolean {
  const presented = Buffer.from(hashOrderAccessToken(token), 'hex');
  const stored = Buffer.from(storedHash, 'hex');
  return presented.length === stored.length && timingSafeEqual(presented, stored);
}

function uuidToBytes(uuid: string): Buffer {
  return Buffer.from(uuid.replaceAll('-', ''), 'hex');
}

function bytesToUuid(b: Buffer): string {
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
