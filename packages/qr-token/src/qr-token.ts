import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Token printed (inside a URL) on each printer's QR sticker: https://<checkout>/q/<token>
 *
 * Format:  v1.<payload>.<signature>         (base64url, ~73 characters)
 *   payload   = 35 bytes: printerId (16) | tenantId (16) | qrVersion (uint16 BE) | kid (uint8)
 *   signature = first 16 bytes of HMAC-SHA256(key[kid], "v1." + payload)
 *
 * Server-side only: the secret keys never reach the browser.
 */

const PREFIX = 'v1';
const PAYLOAD_BYTES = 35;
const SIGNATURE_BYTES = 16;
const MIN_KEY_BYTES = 32;

export interface QrClaims {
  readonly printerId: string;
  readonly tenantId: string;
  /** Must equal printers.qr_version; bump it in the DB to revoke every sticker of a printer. */
  readonly qrVersion: number;
}

/** Signing keys by id. Keep old keys here until every sticker signed with them has been replaced. */
export interface QrKeyring {
  readonly currentKid: number;
  readonly keys: ReadonlyMap<number, Buffer>;
}

export type QrVerifyResult =
  | { readonly ok: true; readonly claims: QrClaims; readonly kid: number }
  | { readonly ok: false; readonly reason: 'MALFORMED' | 'UNKNOWN_KEY' | 'BAD_SIGNATURE' };

export function createKeyring(currentKid: number, keys: Record<number, string>): QrKeyring {
  const map = new Map<number, Buffer>();
  for (const [kid, base64] of Object.entries(keys)) {
    const id = Number(kid);
    const key = Buffer.from(base64, 'base64');
    if (!Number.isInteger(id) || id < 0 || id > 255) throw new Error(`QR key id must be 0..255, got ${kid}`);
    if (key.length < MIN_KEY_BYTES) throw new Error(`QR key ${kid} must be at least ${MIN_KEY_BYTES} bytes`);
    map.set(id, key);
  }
  if (!map.has(currentKid)) throw new Error(`Current QR key ${currentKid} is not in the keyring`);
  return { currentKid, keys: map };
}

export function signQrToken(claims: QrClaims, keyring: QrKeyring): string {
  if (!Number.isInteger(claims.qrVersion) || claims.qrVersion < 1 || claims.qrVersion > 0xffff) {
    throw new Error(`qrVersion must be 1..65535, got ${claims.qrVersion}`);
  }
  const payload = Buffer.alloc(PAYLOAD_BYTES);
  uuidToBytes(claims.printerId).copy(payload, 0);
  uuidToBytes(claims.tenantId).copy(payload, 16);
  payload.writeUInt16BE(claims.qrVersion, 32);
  payload.writeUInt8(keyring.currentKid, 34);

  const encoded = payload.toString('base64url');
  const key = keyring.keys.get(keyring.currentKid)!;
  return `${PREFIX}.${encoded}.${signature(key, encoded).toString('base64url')}`;
}

export function verifyQrToken(token: string, keyring: QrKeyring): QrVerifyResult {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== PREFIX) return { ok: false, reason: 'MALFORMED' };
  const [, encoded, sig] = parts as [string, string, string];

  const payload = decodeExact(encoded, PAYLOAD_BYTES);
  const given = decodeExact(sig, SIGNATURE_BYTES);
  if (!payload || !given) return { ok: false, reason: 'MALFORMED' };

  const kid = payload.readUInt8(34);
  const key = keyring.keys.get(kid);
  if (!key) return { ok: false, reason: 'UNKNOWN_KEY' };

  // Constant-time comparison: a normal === leaks, through timing, how many leading bytes matched.
  if (!timingSafeEqual(signature(key, encoded), given)) return { ok: false, reason: 'BAD_SIGNATURE' };

  return {
    ok: true,
    kid,
    claims: {
      printerId: bytesToUuid(payload.subarray(0, 16)),
      tenantId: bytesToUuid(payload.subarray(16, 32)),
      qrVersion: payload.readUInt16BE(32),
    },
  };
}

function signature(key: Buffer, encodedPayload: string): Buffer {
  return createHmac('sha256', key).update(`${PREFIX}.${encodedPayload}`).digest().subarray(0, SIGNATURE_BYTES);
}

/** Decodes base64url and rejects anything that does not round-trip (non-canonical or wrong length). */
function decodeExact(value: string, bytes: number): Buffer | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  const buf = Buffer.from(value, 'base64url');
  if (buf.length !== bytes || buf.toString('base64url') !== value) return null;
  return buf;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuidToBytes(uuid: string): Buffer {
  if (!UUID_RE.test(uuid)) throw new Error(`Not a UUID: ${uuid}`);
  return Buffer.from(uuid.replaceAll('-', ''), 'hex');
}

function bytesToUuid(bytes: Buffer): string {
  const h = bytes.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
