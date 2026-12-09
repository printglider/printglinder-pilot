import { describe, expect, it } from 'vitest';
import { ERROR_TEXT } from '@/lib/api/error-messages';
import {
  agentStatusHelp,
  canLinkDevice,
  canSearch,
  createAgentError,
  discoveryError,
  discoveryRefetchInterval,
  pairingCodeError,
  parseProbeInput,
  revokeSummary,
  searchBlockedReason,
} from './connector-rules';

describe('connector status (D-118)', () => {
  it('tells online from offline only for a paired connector', () => {
    expect(agentStatusHelp({ online: true, status: 'PAIRED' })).toContain('Connected');
    expect(agentStatusHelp({ online: false, status: 'PAIRED' })).toContain('Offline');
    expect(agentStatusHelp({ online: false, status: 'PAIRING_EXPIRED' })).toContain('expired');
  });

  it('sums up a revocation, leaving out what is zero', () => {
    expect(revokeSummary({ detachedPrinters: 0, unfinishedJobs: 0 })).toBe('Connector revoked.');
    expect(revokeSummary({ detachedPrinters: 1, unfinishedJobs: 0 })).toBe('Connector revoked. 1 printer is left without a connector.');
    expect(revokeSummary({ detachedPrinters: 2, unfinishedJobs: 3 })).toBe(
      'Connector revoked. 2 printers are left without a connector. 3 orders need attention.',
    );
    expect(revokeSummary({ detachedPrinters: 0, unfinishedJobs: 1 })).toBe('Connector revoked. 1 order needs attention.');
  });
});

describe('searching for printers (D-132)', () => {
  it('needs the connector online and not revoked', () => {
    expect(canSearch({ online: true, status: 'PAIRED' })).toBe(true);
    expect(canSearch({ online: false, status: 'PAIRED' })).toBe(false);
    expect(canSearch({ online: true, status: 'REVOKED' })).toBe(false);
  });

  it('says why it cannot search, and nothing when it can', () => {
    expect(searchBlockedReason({ online: true, status: 'PAIRED' })).toBeNull();
    expect(searchBlockedReason({ online: false, status: 'PAIRED' })).toContain('offline');
    expect(searchBlockedReason({ online: false, status: 'WAITING_FOR_PAIRING' })).toContain('Pair the connector first');
    expect(searchBlockedReason({ online: false, status: 'PAIRING_EXPIRED' })).toContain('Pair the connector first');
    expect(searchBlockedReason({ online: true, status: 'REVOKED' })).toContain('revoked');
  });

  it('polls every 2 s only while PENDING', () => {
    expect(discoveryRefetchInterval({ status: 'PENDING' })).toBe(2000);
    expect(discoveryRefetchInterval({ status: 'DONE' })).toBe(false);
    expect(discoveryRefetchInterval({ status: 'EXPIRED' })).toBe(false);
    expect(discoveryRefetchInterval(undefined)).toBe(false);
  });

  it('links only a free device that takes PDF (unknown is allowed)', () => {
    expect(canLinkDevice({ linkedPrinter: null, acceptsPdf: true })).toBe(true);
    expect(canLinkDevice({ linkedPrinter: null, acceptsPdf: null })).toBe(true);
    expect(canLinkDevice({ linkedPrinter: null, acceptsPdf: false })).toBe(false);
    expect(canLinkDevice({ linkedPrinter: { id: 'x', name: 'Front desk' }, acceptsPdf: true })).toBe(false);
  });
});

describe('parseProbeInput', () => {
  it('splits by commas, spaces and lines, trims and drops repeats', () => {
    expect(parseProbeInput(' 192.168.1.20, printer.local:631\n192.168.1.20 ipp://10.0.0.5/ipp/print ')).toEqual({
      ok: true,
      probe: ['192.168.1.20', 'printer.local:631', 'ipp://10.0.0.5/ipp/print'],
    });
  });

  it('is optional', () => {
    expect(parseProbeInput('   ')).toEqual({ ok: true, probe: [] });
  });

  it('names the address the contract refuses', () => {
    expect(parseProbeInput('192.168.1.20, http://evil.example/x')).toEqual({
      ok: false,
      message: '“http://evil.example/x” isn\'t an IP address, a host name or an ipp:// address.',
    });
  });

  it('takes at most 10 addresses, like the API', () => {
    const eleven = Array.from({ length: 11 }, (_, i) => `10.0.0.${i + 1}`).join(',');
    expect(parseProbeInput(eleven)).toEqual({ ok: false, message: 'At most 10 addresses.' });
  });
});

describe('connector errors', () => {
  it.each([
    [discoveryError('AGENT_OFFLINE'), ERROR_TEXT.agentOffline],
    [discoveryError('AGENT_REVOKED'), ERROR_TEXT.agentRevoked],
    [discoveryError('DISCOVERY_NOT_FOUND'), ERROR_TEXT.discoveryNotFound],
    [discoveryError('OWNER_ONLY'), ERROR_TEXT.ownerOnly],
    [pairingCodeError('AGENT_REVOKED'), ERROR_TEXT.agentRevokedNoCode],
    [pairingCodeError('AGENT_NOT_FOUND'), ERROR_TEXT.agentNotFound],
    [createAgentError('LOCATION_NOT_FOUND'), ERROR_TEXT.chosenLocationNotFound],
    [createAgentError('INTERNAL_ERROR'), ERROR_TEXT.unexpected],
  ])('%s', (actual, expected) => {
    expect(actual).toBe(expected);
  });
});
