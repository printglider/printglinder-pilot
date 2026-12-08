import { describe, expect, it } from 'vitest';
import { loadEnv } from './env.js';

const base = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  SYSTEM_DATABASE_URL: 'postgresql://s:p@localhost:5432/db',
  QR_KEYRING: JSON.stringify({ currentKid: 1, keys: { 1: 'a'.repeat(44) } }),
};

describe('CORS_ORIGINS', () => {
  it('defaults to no allowed origin (fail-closed)', () => {
    expect(loadEnv(base).CORS_ORIGINS).toEqual([]);
  });

  it('parses a comma-separated list of exact origins', () => {
    const env = loadEnv({ ...base, CORS_ORIGINS: 'http://localhost:3001, https://checkout.example.com' });
    expect(env.CORS_ORIGINS).toEqual(['http://localhost:3001', 'https://checkout.example.com']);
  });

  it.each(['*', 'http://localhost:3001/', 'https://example.com/path', 'localhost:3001'])('rejects %s', (value) => {
    expect(() => loadEnv({ ...base, CORS_ORIGINS: value })).toThrow(/CORS_ORIGINS/);
  });
});

describe('edge agent settings', () => {
  it('defaults to the local WebSocket URL and the fake payment provider', () => {
    const env = loadEnv(base);
    expect(env.AGENT_WS_URL).toBe('ws://localhost:3000/agent/v1');
    expect(env.PAYMENT_PROVIDER).toBe('fake');
  });

  it('requires the system database URL', () => {
    const { SYSTEM_DATABASE_URL: _, ...withoutSystem } = base;
    expect(() => loadEnv(withoutSystem)).toThrow(/SYSTEM_DATABASE_URL/);
  });

  it('refuses the fake payment provider, the fake admin login and a plain ws:// URL in production', () => {
    const prod = { ...base, NODE_ENV: 'production', SALES_TAX_BPS: '700' };
    // Until Square or Stripe is wired (D-099), production cannot start at all: on purpose.
    expect(() => loadEnv({ ...prod, AGENT_WS_URL: 'wss://api.example.com/agent/v1' })).toThrow(/PAYMENT_PROVIDER/);
    expect(() => loadEnv(prod)).toThrow(/AGENT_WS_URL/);
    // Same for the admin login until Clerk is wired (D-111).
    expect(() => loadEnv(prod)).toThrow(/ADMIN_AUTH_PROVIDER/);
  });
});

describe('CHECKOUT_BASE_URL (D-119)', () => {
  it('defaults to the local checkout and takes an exact origin', () => {
    expect(loadEnv(base).CHECKOUT_BASE_URL).toBe('http://localhost:3001');
    expect(loadEnv({ ...base, CHECKOUT_BASE_URL: 'https://print.example.com' }).CHECKOUT_BASE_URL).toBe('https://print.example.com');
  });

  it.each(['https://print.example.com/', 'https://print.example.com/q', 'print.example.com'])('rejects %s', (value) => {
    expect(() => loadEnv({ ...base, CHECKOUT_BASE_URL: value })).toThrow(/CHECKOUT_BASE_URL/);
  });

  it('must be https:// in production, so the default never reaches a sticker', () => {
    expect(() => loadEnv({ ...base, NODE_ENV: 'production', SALES_TAX_BPS: '700' })).toThrow(/CHECKOUT_BASE_URL/);
  });
});
