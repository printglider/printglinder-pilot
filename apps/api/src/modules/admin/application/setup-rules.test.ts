import { describe, expect, it } from 'vitest';
import { agentStatus, agentsToResync, placementProblem, type AgentVisiblePrinter } from './setup-rules.js';

describe('placementProblem', () => {
  const here = { locationId: 'L1', revoked: false };

  it('a printer without a connector, or with one of its own location, is fine', () => {
    expect(placementProblem('L1', null, null)).toBeNull();
    expect(placementProblem('L1', 'A1', here)).toBeNull();
  });

  it('refuses unknown, revoked and other-location connectors', () => {
    expect(placementProblem('L1', 'A1', null)).toBe('AGENT_NOT_FOUND');
    expect(placementProblem('L1', 'A1', { ...here, revoked: true })).toBe('AGENT_REVOKED');
    expect(placementProblem('L2', 'A1', here)).toBe('AGENT_IN_OTHER_LOCATION');
  });
});

describe('agentsToResync', () => {
  const printer: AgentVisiblePrinter = { agentId: 'A1', name: 'Front', vendor: 'KYOCERA', ippUri: 'ipp://10.0.0.5/ipp/print', enabled: true };

  it('a new printer syncs its connector, if it has one', () => {
    expect(agentsToResync(null, printer)).toEqual(['A1']);
    expect(agentsToResync(null, { ...printer, agentId: null })).toEqual([]);
  });

  it('moving a printer syncs the old and the new connector', () => {
    expect(agentsToResync(printer, { ...printer, agentId: 'A2' })).toEqual(['A1', 'A2']);
    expect(agentsToResync(printer, { ...printer, agentId: null })).toEqual(['A1']);
    expect(agentsToResync({ ...printer, agentId: null }, printer)).toEqual(['A1']);
  });

  it('a field the connector sees syncs it; nothing else does', () => {
    expect(agentsToResync(printer, { ...printer, ippUri: 'ipp://10.0.0.6/ipp/print' })).toEqual(['A1']);
    expect(agentsToResync(printer, { ...printer, enabled: false })).toEqual(['A1']);
    expect(agentsToResync(printer, { ...printer })).toEqual([]);
    expect(agentsToResync({ ...printer, agentId: null }, { ...printer, agentId: null, name: 'Back' })).toEqual([]);
  });
});

describe('agentStatus', () => {
  const now = new Date('2027-01-20T15:00:00Z');
  const later = new Date('2027-01-20T15:10:00Z');
  const earlier = new Date('2027-01-20T14:50:00Z');

  it('revoked wins over everything', () => {
    expect(agentStatus({ revokedAt: earlier, paired: true, pairingExpiresAt: null }, now)).toBe('REVOKED');
  });

  it('paired, waiting for its code, or with an expired code', () => {
    expect(agentStatus({ revokedAt: null, paired: true, pairingExpiresAt: null }, now)).toBe('PAIRED');
    expect(agentStatus({ revokedAt: null, paired: false, pairingExpiresAt: later }, now)).toBe('WAITING_FOR_PAIRING');
    expect(agentStatus({ revokedAt: null, paired: false, pairingExpiresAt: earlier }, now)).toBe('PAIRING_EXPIRED');
    expect(agentStatus({ revokedAt: null, paired: false, pairingExpiresAt: null }, now)).toBe('PAIRING_EXPIRED');
  });
});
