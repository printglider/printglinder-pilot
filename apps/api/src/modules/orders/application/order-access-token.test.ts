import { describe, expect, it } from 'vitest';
import {
  issueOrderAccessToken,
  matchesOrderAccessHash,
  parseOrderAccessToken,
} from './order-access-token.js';
import { generateShortCode, SHORT_CODE_LENGTH } from './short-code.js';

const claims = { orderId: '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b', tenantId: '0193a1b2-0000-7000-8000-000000000001' };

describe('order access token', () => {
  it('carries the ids and matches only its own hash', () => {
    const a = issueOrderAccessToken(claims);
    const b = issueOrderAccessToken(claims);
    expect(a.token).toHaveLength(64);
    expect(parseOrderAccessToken(a.token)).toEqual(claims);
    expect(a.token).not.toBe(b.token); // same order, different secret
    expect(matchesOrderAccessHash(a.token, a.hash)).toBe(true);
    expect(matchesOrderAccessHash(b.token, a.hash)).toBe(false);
  });

  it('rejects malformed tokens', () => {
    for (const bad of ['', 'abc', 'x'.repeat(63), '!'.repeat(64)]) {
      expect(parseOrderAccessToken(bad)).toBeNull();
    }
  });
});

describe('short code', () => {
  it('uses only unambiguous characters', () => {
    for (let i = 0; i < 200; i++) {
      const code = generateShortCode();
      expect(code).toHaveLength(SHORT_CODE_LENGTH);
      expect(code).not.toMatch(/[01OIL5S8B]/);
    }
  });
});
