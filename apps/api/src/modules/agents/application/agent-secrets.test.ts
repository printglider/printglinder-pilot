import { PairRequest, PairResponse } from '@selfprint/edge-protocol';
import { describe, expect, it } from 'vitest';
import { generateAgentKey, generatePairingCode, hashAgentSecret } from './agent-secrets.js';

describe('agent secrets', () => {
  it('agent keys are long, random and accepted by the protocol', () => {
    const a = generateAgentKey();
    expect(a).not.toBe(generateAgentKey());
    expect(PairResponse.shape.agentKey.safeParse(a).success).toBe(true);
  });

  it('pairing codes match the protocol and avoid look-alike characters', () => {
    for (let i = 0; i < 200; i++) {
      const code = generatePairingCode();
      expect(PairRequest.shape.pairingCode.safeParse(code).success).toBe(true);
      expect(code).not.toMatch(/[01OI]/);
    }
  });

  it('hashes are hex SHA-256 and differ per secret', () => {
    expect(hashAgentSecret('ABCD2345')).toMatch(/^[a-f0-9]{64}$/);
    expect(hashAgentSecret('ABCD2345')).not.toBe(hashAgentSecret('ABCD2346'));
  });
});
