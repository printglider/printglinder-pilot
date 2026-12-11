import { describe, expect, it } from 'vitest';
import { ERROR_TEXT } from '@/lib/api/error-messages';
import {
  canLinkDevice,
  canSearch,
  createAgentError,
  discoveryError,
  discoveryRefetchInterval,
  pairingCodeError,
  parseProbeInput,
  revokeSummary,
  searchBlockedReason,
  connectorCounts,
  connectorHelp,
  connectorState,
  connectorsNote,
  connectorDetail,
  connectorsForList,
  connectorsSummary,
  emptyLocationHint,
  locationConnector,
  newCodeWarning,
  printerSettingsUrl,
  revokeConsequences,
  withNewCode,
} from './connector-rules';

describe('revoking a connector (D-118)', () => {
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

describe('connectorState', () => {
  const NOW = Date.parse('2026-12-10T15:00:00Z');
  const later = '2026-12-10T15:10:00Z';
  const earlier = '2026-12-10T14:50:00Z';

  it('online connectors pulse and offer to find printers', () => {
    expect(connectorState({ status: 'PAIRED', online: true, pairingExpiresAt: null }, NOW)).toMatchObject({ tone: 'ok', glyph: 'online', live: true, next: 'find' });
    expect(connectorState({ status: 'PAIRED', online: false, pairingExpiresAt: null }, NOW)).toMatchObject({ tone: 'bad', glyph: 'offline', label: 'Offline', next: 'open' });
  });

  it('a waiting code reads as expired once its time is up, before the sweep renames it', () => {
    expect(connectorState({ status: 'WAITING_FOR_PAIRING', online: false, pairingExpiresAt: later }, NOW)).toMatchObject({ glyph: 'waiting', label: 'Waiting to pair', next: 'code' });
    expect(connectorState({ status: 'WAITING_FOR_PAIRING', online: false, pairingExpiresAt: earlier }, NOW)).toMatchObject({ glyph: 'expired', label: 'Code expired', next: 'code' });
    expect(connectorState({ status: 'PAIRING_EXPIRED', online: false, pairingExpiresAt: earlier }, NOW)).toMatchObject({ label: 'Code expired' });
    expect(connectorState({ status: 'REVOKED', online: false, pairingExpiresAt: null }, NOW)).toMatchObject({ glyph: 'revoked', label: 'Revoked', next: 'open' });
  });

  it('sums them up for the menu, without the revoked ones', () => {
    const online = { status: 'PAIRED' as const, online: true, pairingExpiresAt: null };
    const offline = { status: 'PAIRED' as const, online: false, pairingExpiresAt: null };
    const waiting = { status: 'WAITING_FOR_PAIRING' as const, online: false, pairingExpiresAt: later };
    const revoked = { status: 'REVOKED' as const, online: false, pairingExpiresAt: null };
    expect(connectorsSummary([], NOW)).toEqual({ tone: 'idle', text: 'No connectors yet' });
    expect(connectorsSummary([revoked], NOW)).toEqual({ tone: 'idle', text: 'No connectors yet' });
    expect(connectorsSummary([online], NOW)).toEqual({ tone: 'ok', text: '1 connector online' });
    expect(connectorsSummary([online, waiting, revoked], NOW)).toEqual({ tone: 'warn', text: '1 connector online, 1 to pair' });
    expect(connectorsSummary([online, offline], NOW)).toEqual({ tone: 'bad', text: '1 connector online, 1 offline' });
    expect(connectorsSummary([online, online, waiting], NOW)).toEqual({ tone: 'warn', text: '2 connectors online, 1 to pair' });
    expect(connectorsSummary([waiting, waiting], NOW)).toEqual({ tone: 'idle', text: '2 connectors to pair' });
  });

  it('names the connectors that need something, for the overview', () => {
    const agent = (name: string, status: 'PAIRED' | 'WAITING_FOR_PAIRING', online: boolean) => ({ name, status, online, pairingExpiresAt: later });
    expect(connectorsNote([], NOW)).toBe('Add one on a PC at each location.');
    expect(connectorsNote([agent('Front PC', 'PAIRED', true)], NOW)).toBe('It is sending orders.');
    expect(connectorsNote([agent('Front PC', 'PAIRED', true), agent('Gables PC', 'WAITING_FOR_PAIRING', false)], NOW)).toBe('Gables PC is waiting to pair.');
    expect(connectorsNote([agent('A', 'PAIRED', false), agent('B', 'PAIRED', false), agent('C', 'PAIRED', false)], NOW)).toBe(
      'A is offline. B is offline. 1 more needs a look.',
    );
  });

  it('counts online, offline and to pair, leaving revoked ones out', () => {
    const agents = [
      { status: 'PAIRED' as const, online: true, pairingExpiresAt: null },
      { status: 'PAIRED' as const, online: false, pairingExpiresAt: null },
      { status: 'PAIRING_EXPIRED' as const, online: false, pairingExpiresAt: earlier },
      { status: 'REVOKED' as const, online: false, pairingExpiresAt: null },
    ];
    expect(connectorCounts(agents, NOW)).toEqual({ active: 3, online: 1, offline: 1, toPair: 1 });
  });

  it('finds the connector of a location, the online one first and never a revoked one', () => {
    const at = (name: string, locationId: string, status: 'PAIRED' | 'REVOKED' | 'WAITING_FOR_PAIRING', online: boolean) => ({
      name,
      status,
      online,
      pairingExpiresAt: later,
      location: { id: locationId, name: locationId },
    });
    const agents = [at('Old', 'brickell', 'REVOKED', false), at('Spare', 'brickell', 'WAITING_FOR_PAIRING', false), at('Front', 'brickell', 'PAIRED', true)];
    expect(locationConnector(agents, 'brickell', NOW)?.name).toBe('Front');
    expect(locationConnector(agents.slice(0, 2), 'brickell', NOW)?.name).toBe('Spare');
    expect(locationConnector(agents.slice(0, 1), 'brickell', NOW)).toBeNull();
    expect(locationConnector(agents, 'gables', NOW)).toBeNull();
  });

  it('tells an empty location its next step', () => {
    expect(emptyLocationHint(null)).toBe('No printers here yet. Add them now and link them once a connector is set up on a PC here.');
    expect(emptyLocationHint({ name: 'Front PC', kind: 'online' })).toBe('No printers here yet. Front PC can look for them on its network.');
    expect(emptyLocationHint({ name: 'Front PC', kind: 'offline' })).toMatch(/offline: you can still add one by its address/);
    expect(emptyLocationHint({ name: 'Gables PC', kind: 'waiting' })).toBe('No printers here yet. Pair Gables PC to look for them, or add one by its address.');
  });

  it('says when a connector was seen, or until when its code works', () => {
    const seen = new Date(NOW - 3 * 60_000).toISOString();
    expect(connectorDetail({ status: 'PAIRED', online: true, pairingExpiresAt: null, lastSeenAt: seen }, NOW)).toBe('Seen 3 minutes ago.');
    expect(connectorDetail({ status: 'PAIRED', online: false, pairingExpiresAt: null, lastSeenAt: seen }, NOW)).toMatch(/^Last seen 3 minutes ago\. The shop/);
    expect(connectorDetail({ status: 'WAITING_FOR_PAIRING', online: false, pairingExpiresAt: later, lastSeenAt: null }, NOW)).toMatch(/^Its code works until /);
    expect(connectorDetail({ status: 'REVOKED', online: false, pairingExpiresAt: null, lastSeenAt: seen }, NOW)).toBe("It can't connect again.");
  });

  it('lists the revoked connectors last, keeping the order of the others', () => {
    const agents = [{ name: 'A', status: 'REVOKED' }, { name: 'B', status: 'PAIRED' }, { name: 'C', status: 'WAITING_FOR_PAIRING' }] as const;
    expect(connectorsForList(agents).map((agent) => agent.name)).toEqual(['B', 'C', 'A']);
  });

  it('says what revoking does before it happens', () => {
    const location = { id: 'brickell', name: 'Brickell' };
    const two = [
      { id: '1', name: 'Front desk' },
      { id: '2', name: 'Lobby' },
    ];
    expect(revokeConsequences({ status: 'PAIRED', printers: two, location })[0]).toBe(
      'Its 2 printers take no orders until you link them to another connector at Brickell.',
    );
    expect(revokeConsequences({ status: 'PAIRED', printers: two.slice(0, 1), location })[0]).toBe(
      'Its printer takes no orders until you link it to another connector at Brickell.',
    );
    expect(revokeConsequences({ status: 'WAITING_FOR_PAIRING', printers: [], location })[0]).toBe('Its pairing code stops working right away.');
  });

  it('links only to a bare printer address, never to what the network could slip in', () => {
    expect(printerSettingsUrl('192.168.1.50')).toBe('http://192.168.1.50');
    expect(printerSettingsUrl('printer.local:8080')).toBe('http://printer.local:8080');
    expect(printerSettingsUrl('evil.com/path')).toBeNull();
    expect(printerSettingsUrl('user@evil.com')).toBeNull();
    expect(printerSettingsUrl('javascript:alert(1)')).toBeNull();
    expect(printerSettingsUrl('"><script>')).toBeNull();
  });

  it('asks before a new code only when it stops something', () => {
    expect(newCodeWarning({ status: 'PAIRED', online: true, pairingExpiresAt: null }, NOW)?.destructive).toBe(true);
    expect(newCodeWarning({ status: 'WAITING_FOR_PAIRING', online: false, pairingExpiresAt: later }, NOW)).toEqual({
      text: 'The code you have now stops working.',
      destructive: false,
    });
    expect(newCodeWarning({ status: 'WAITING_FOR_PAIRING', online: false, pairingExpiresAt: '2026-12-10T14:00:00Z' }, NOW)).toBeNull();
    expect(newCodeWarning({ status: 'PAIRING_EXPIRED', online: false, pairingExpiresAt: null }, NOW)).toBeNull();
  });

  it('marks only the connector with the new code as waiting for it', () => {
    const agents = [
      { id: 'a', status: 'PAIRED', pairingExpiresAt: null },
      { id: 'b', status: 'PAIRED', pairingExpiresAt: null },
    ] as const;
    expect(withNewCode(agents, { agentId: 'b', expiresAt: later })).toEqual([
      { id: 'a', status: 'PAIRED', pairingExpiresAt: null },
      { id: 'b', status: 'WAITING_FOR_PAIRING', pairingExpiresAt: later },
    ]);
  });
});

describe('connectorHelp (D-153)', () => {
  it('explains what a connector is when the location has none', () => {
    expect(connectorHelp(null, 'Downtown')).toMatch(/small program on a PC at Downtown/);
  });

  it('says the next step for each state, and nothing when it is online', () => {
    expect(connectorHelp({ name: 'Front PC', kind: 'online' }, 'Downtown')).toBeNull();
    expect(connectorHelp({ name: 'Front PC', kind: 'offline' }, 'Downtown')).toMatch(/^Front PC is offline/);
    expect(connectorHelp({ name: 'Front PC', kind: 'waiting' }, 'Downtown')).toMatch(/Paste its pairing code/);
    expect(connectorHelp({ name: 'Front PC', kind: 'expired' }, 'Downtown')).toMatch(/ran out/);
  });
});
