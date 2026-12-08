import { describe, expect, it } from 'vitest';
import {
  agentStatus,
  agentsToResync,
  LINK_CHANGED_REASON,
  linkedPrinterFor,
  nextDeviceUuid,
  NOT_LINKED_REASON,
  placementProblem,
  statusAfterLinkChange,
  type AgentVisiblePrinter,
  type LinkCandidate,
} from './setup-rules.js';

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
  const printer: AgentVisiblePrinter = {
    agentId: 'A1',
    name: 'Front',
    vendor: 'KYOCERA',
    ippUri: 'ipp://10.0.0.5/ipp/print',
    deviceUuid: null,
    enabled: true,
  };

  it('linking or unlinking a printer syncs its connector; an unlinked printer syncs nobody (D-131)', () => {
    const unlinked = { ...printer, ippUri: null };
    expect(agentsToResync(null, unlinked)).toEqual([]);
    expect(agentsToResync(unlinked, printer)).toEqual(['A1']);
    expect(agentsToResync(printer, unlinked)).toEqual(['A1']);
    expect(agentsToResync(unlinked, { ...unlinked, name: 'Back', enabled: false })).toEqual([]);
    expect(agentsToResync(unlinked, { ...unlinked, agentId: 'A2' })).toEqual([]);
  });

  it('a new device uuid syncs the connector, which checks it before printing (D-130)', () => {
    expect(agentsToResync(printer, { ...printer, deviceUuid: '4509a320-00a0-008f-00b6-002507510eca' })).toEqual(['A1']);
  });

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

describe('nextDeviceUuid (D-134)', () => {
  const linked = { ippUri: 'ipp://10.0.0.5/ipp/print', deviceUuid: '4509a320-00a0-008f-00b6-002507510eca' };

  it('takes the device sent with the address, in lowercase', () => {
    expect(nextDeviceUuid({ ippUri: null, deviceUuid: null }, { ippUri: 'ipp://10.0.0.9/ipp/print', deviceUuid: 'AAAAAAAA-0000-0000-0000-00000000000B' })).toBe(
      'aaaaaaaa-0000-0000-0000-00000000000b',
    );
    expect(nextDeviceUuid(linked, { deviceUuid: null })).toBeNull();
  });

  it('a new address without a device clears it; the same address keeps it', () => {
    expect(nextDeviceUuid(linked, { ippUri: 'ipp://10.0.0.9/ipp/print' })).toBeNull();
    expect(nextDeviceUuid(linked, { ippUri: null })).toBeNull();
    expect(nextDeviceUuid(linked, { ippUri: linked.ippUri })).toBe(linked.deviceUuid);
    expect(nextDeviceUuid(linked, {})).toBe(linked.deviceUuid);
  });
});

describe('statusAfterLinkChange (D-134)', () => {
  const link = { agentId: 'A1', ippUri: 'ipp://10.0.0.5/ipp/print', deviceUuid: null };

  it('a new printer is OFFLINE; without a device it says why', () => {
    expect(statusAfterLinkChange(null, link)).toEqual({ status: 'OFFLINE', statusReasons: [] });
    expect(statusAfterLinkChange(null, { ...link, ippUri: null })).toEqual({ status: 'OFFLINE', statusReasons: [NOT_LINKED_REASON] });
  });

  it('a new connector, address or device waits for the connector to report it again', () => {
    expect(statusAfterLinkChange(link, { ...link, ippUri: 'ipp://10.0.0.9/ipp/print' })).toEqual({ status: 'OFFLINE', statusReasons: [LINK_CHANGED_REASON] });
    expect(statusAfterLinkChange(link, { ...link, agentId: 'A2' })).toEqual({ status: 'OFFLINE', statusReasons: [LINK_CHANGED_REASON] });
    expect(statusAfterLinkChange(link, { ...link, deviceUuid: 'aaaaaaaa-0000-0000-0000-00000000000b' })?.status).toBe('OFFLINE');
    expect(statusAfterLinkChange(link, { ...link, ippUri: null })).toEqual({ status: 'OFFLINE', statusReasons: [NOT_LINKED_REASON] });
    expect(statusAfterLinkChange(link, { ...link, agentId: null })).toEqual({ status: 'OFFLINE', statusReasons: [NOT_LINKED_REASON] });
  });

  it('anything else keeps the status the connector reported', () => {
    expect(statusAfterLinkChange(link, { ...link })).toBeNull();
  });
});

describe('linkedPrinterFor (D-132)', () => {
  const device = '4509a320-00a0-008f-00b6-002507510eca';
  const uri = 'ipp://192.168.1.50/ipp/print';
  const printer = (id: string, fields: Partial<LinkCandidate>): LinkCandidate => ({
    id,
    name: `Printer ${id}`,
    agentId: 'A1',
    ippUri: uri,
    deviceUuid: null,
    ...fields,
  });

  it('by device uuid first, anywhere in the shop', () => {
    const elsewhere = printer('1', { agentId: 'A9', ippUri: 'ipp://10.9.9.9/ipp/print', deviceUuid: device });
    expect(linkedPrinterFor({ uri, deviceUuid: device }, 'A1', [printer('2', {}), elsewhere])).toEqual({ id: '1', name: 'Printer 1' });
  });

  it('else by address, only on the same connector', () => {
    expect(linkedPrinterFor({ uri, deviceUuid: null }, 'A1', [printer('1', {})])).toEqual({ id: '1', name: 'Printer 1' });
    expect(linkedPrinterFor({ uri, deviceUuid: device }, 'A1', [printer('1', {})])).toEqual({ id: '1', name: 'Printer 1' });
    expect(linkedPrinterFor({ uri, deviceUuid: null }, 'A2', [printer('1', {})])).toBeNull();
  });

  it('an address that now answers with another device is free', () => {
    const other = 'aaaaaaaa-0000-0000-0000-00000000000b';
    expect(linkedPrinterFor({ uri, deviceUuid: other }, 'A1', [printer('1', { deviceUuid: device })])).toBeNull();
    expect(linkedPrinterFor({ uri: 'ipp://192.168.1.51/ipp/print', deviceUuid: null }, 'A1', [printer('1', {})])).toBeNull();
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
