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
  it('defaults to the local WebSocket URL and dev endpoints off', () => {
    const env = loadEnv(base);
    expect(env.AGENT_WS_URL).toBe('ws://localhost:3000/agent/v1');
    expect(env.DEV_ENDPOINTS).toBe(false);
  });

  it('requires the system database URL', () => {
    const { SYSTEM_DATABASE_URL: _, ...withoutSystem } = base;
    expect(() => loadEnv(withoutSystem)).toThrow(/SYSTEM_DATABASE_URL/);
  });

  it('refuses dev endpoints and a plain ws:// URL in production', () => {
    const prod = { ...base, NODE_ENV: 'production', SALES_TAX_BPS: '700' };
    expect(() => loadEnv({ ...prod, DEV_ENDPOINTS: 'true', AGENT_WS_URL: 'wss://api.example.com/agent/v1' })).toThrow(/DEV_ENDPOINTS/);
    expect(() => loadEnv(prod)).toThrow(/AGENT_WS_URL/);
    expect(loadEnv({ ...prod, AGENT_WS_URL: 'wss://api.example.com/agent/v1' }).DEV_ENDPOINTS).toBe(false);
  });
});
