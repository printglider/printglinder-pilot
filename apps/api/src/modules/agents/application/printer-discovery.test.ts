import { describe, expect, it } from 'vitest';
import { agentIsOnline, onlineSince } from './agent-liveness.js';
import { DISCOVERY_TIMEOUT_SECONDS, discoveryExpiresAt, discoveryStatus, normalizeDiscoveryResult } from './printer-discovery.js';

const T0 = new Date('2027-01-20T15:00:00.000Z');
const plus = (seconds: number) => new Date(T0.getTime() + seconds * 1000);

describe('discoveryStatus (D-132)', () => {
  it('pending until the answer or the timeout, whichever comes first', () => {
    expect(discoveryStatus({ requestedAt: T0, discoveredAt: null }, T0)).toBe('PENDING');
    expect(discoveryStatus({ requestedAt: T0, discoveredAt: null }, plus(DISCOVERY_TIMEOUT_SECONDS - 1))).toBe('PENDING');
    expect(discoveryStatus({ requestedAt: T0, discoveredAt: null }, plus(DISCOVERY_TIMEOUT_SECONDS))).toBe('EXPIRED');
    expect(discoveryStatus({ requestedAt: T0, discoveredAt: plus(20) }, plus(25))).toBe('DONE');
    expect(discoveryStatus({ requestedAt: T0, discoveredAt: plus(20) }, plus(3600))).toBe('DONE');
  });

  it('expires 60 s after the request', () => {
    expect(discoveryExpiresAt(T0)).toEqual(plus(60));
  });
});

describe('normalizeDiscoveryResult', () => {
  it('lowercases device uuids, as printers.device_uuid stores them', () => {
    const printer = {
      uri: 'ipp://10.0.0.5/ipp/print',
      deviceUuid: '4509A320-00A0-008F-00B6-002507510ECA',
      name: 'Front',
      makeAndModel: null,
      host: '10.0.0.5',
      state: 'IDLE' as const,
      acceptsPdf: true,
      color: null,
      duplex: null,
    };
    const result = normalizeDiscoveryResult({ printers: [printer, { ...printer, deviceUuid: null }], unreachable: ['10.0.0.9'] });
    expect(result.printers.map((p) => p.deviceUuid)).toEqual(['4509a320-00a0-008f-00b6-002507510eca', null]);
    expect(result.unreachable).toEqual(['10.0.0.9']);
  });
});

describe('agentIsOnline (D-132)', () => {
  const heartbeat = 15;

  it('seen within three heartbeats, the same rule as the OFFLINE sweep', () => {
    expect(onlineSince(T0, heartbeat)).toEqual(plus(-45));
    expect(agentIsOnline({ lastSeenAt: plus(-45), revokedAt: null }, T0, heartbeat)).toBe(true);
    expect(agentIsOnline({ lastSeenAt: plus(-46), revokedAt: null }, T0, heartbeat)).toBe(false);
  });

  it('never seen or revoked is never online', () => {
    expect(agentIsOnline({ lastSeenAt: null, revokedAt: null }, T0, heartbeat)).toBe(false);
    expect(agentIsOnline({ lastSeenAt: T0, revokedAt: plus(-1) }, T0, heartbeat)).toBe(false);
  });
});
