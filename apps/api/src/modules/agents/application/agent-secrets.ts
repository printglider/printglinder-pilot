import { createHash, randomBytes, randomInt } from 'node:crypto';

/**
 * Secrets of an edge agent (D-020, D-091). Only their SHA-256 is stored, so a leaked database
 * does not let anyone pose as a connector. Both are random and long enough that a plain hash
 * (no salt, no slow KDF) is safe: there is nothing to brute-force from the hash.
 */

/** 32 random bytes, base64url: 43 characters (PairResponse.agentKey requires >= 43). */
export function generateAgentKey(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * 8 characters typed by a person from the admin panel into the connector.
 * No 0/O or 1/I so it cannot be misread. 32^8 ≈ 1.1e12 combinations, valid for 15 minutes.
 */
const PAIRING_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const PAIRING_CODE_TTL_MINUTES = 15;

export function generatePairingCode(): string {
  let code = '';
  for (let i = 0; i < 8; i++) code += PAIRING_ALPHABET[randomInt(PAIRING_ALPHABET.length)];
  return code;
}

export function hashAgentSecret(secret: string): string {
  return createHash('sha256').update(secret, 'utf8').digest('hex');
}
