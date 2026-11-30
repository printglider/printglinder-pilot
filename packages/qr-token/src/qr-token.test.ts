import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createKeyring, signQrToken, verifyQrToken } from './qr-token.ts';

const k1 = randomBytes(32).toString('base64');
const k2 = randomBytes(32).toString('base64');
const claims = {
  printerId: '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b',
  tenantId: '0193a1b2-0000-7000-8000-000000000001',
  qrVersion: 3,
};

describe('QR token', () => {
  it('round-trips claims and stays short enough for a small QR', () => {
    const keyring = createKeyring(1, { 1: k1 });
    const token = signQrToken(claims, keyring);
    expect(token.length).toBeLessThanOrEqual(80);
    expect(verifyQrToken(token, keyring)).toEqual({ ok: true, kid: 1, claims });
  });

  it('detects any tampering with the payload', () => {
    const keyring = createKeyring(1, { 1: k1 });
    const [v, payload, sig] = signQrToken(claims, keyring).split('.') as [string, string, string];
    const other = signQrToken({ ...claims, printerId: '0193a1b2-c3d4-7e5f-8a9b-ffffffffffff' }, keyring).split('.')[1];
    expect(verifyQrToken(`${v}.${other}.${sig}`, keyring)).toEqual({ ok: false, reason: 'BAD_SIGNATURE' });
    expect(payload).not.toBe(other);
  });

  it('rejects tokens signed with another secret', () => {
    const token = signQrToken(claims, createKeyring(1, { 1: k1 }));
    expect(verifyQrToken(token, createKeyring(1, { 1: k2 }))).toEqual({ ok: false, reason: 'BAD_SIGNATURE' });
  });

  it('keeps old stickers valid during key rotation, and rejects removed keys', () => {
    const oldToken = signQrToken(claims, createKeyring(1, { 1: k1 }));
    const rotated = createKeyring(2, { 1: k1, 2: k2 });
    expect(verifyQrToken(oldToken, rotated).ok).toBe(true);
    expect(verifyQrToken(signQrToken(claims, rotated), rotated)).toMatchObject({ ok: true, kid: 2 });
    expect(verifyQrToken(oldToken, createKeyring(2, { 2: k2 }))).toEqual({ ok: false, reason: 'UNKNOWN_KEY' });
  });

  it.each(['', 'v1', 'v2.a.b', 'v1.!!!.abc', 'v1.AAAA.AAAA', 'v1.a.b.c'])('rejects malformed input %j', (bad) => {
    expect(verifyQrToken(bad, createKeyring(1, { 1: k1 }))).toEqual({ ok: false, reason: 'MALFORMED' });
  });

  it('refuses weak keys', () => {
    expect(() => createKeyring(1, { 1: randomBytes(16).toString('base64') })).toThrow(/at least 32 bytes/);
  });
});
