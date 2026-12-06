import { describe, expect, it } from 'vitest';
import { loadEnv } from './env.js';

const base = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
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
