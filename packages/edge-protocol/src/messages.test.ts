import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AgentToCloud, CloudToAgent, PRINTER_DISCOVERY, RELIABLE_TYPES } from './messages.ts';

const base = () => ({ v: 1, id: randomUUID(), sentAt: new Date().toISOString() });

describe('edge protocol v1', () => {
  it('parses a job dispatch from the cloud', () => {
    const msg = CloudToAgent.parse({
      ...base(),
      type: 'job.dispatch',
      payload: {
        jobId: randomUUID(),
        orderId: randomUUID(),
        printerId: randomUUID(),
        jobName: 'SP-7F3K',
        document: {
          url: 'https://bucket.s3.amazonaws.com/clean/abc.pdf?X-Amz-Signature=x',
          urlExpiresAt: new Date(Date.now() + 600_000).toISOString(),
          sha256: 'a'.repeat(64),
          sizeBytes: 1024,
          pageCount: 3,
        },
        options: { paperSize: 'LETTER', colorMode: 'BW', duplex: false, copies: 2 },
        expectedImpressions: 6,
      },
    });
    expect(msg.type).toBe('job.dispatch');
  });

  it('parses a failure with unknown outcome and no counter', () => {
    const msg = AgentToCloud.parse({
      ...base(),
      type: 'job.failed',
      payload: { jobId: randomUUID(), outcome: 'UNKNOWN', impressionsCompleted: null, errorCode: 'connection-lost' },
    });
    expect(msg.type).toBe('job.failed');
  });

  it('rejects unknown versions and types', () => {
    expect(AgentToCloud.safeParse({ ...base(), v: 2, type: 'ack', payload: { ackOf: randomUUID() } }).success).toBe(false);
    expect(AgentToCloud.safeParse({ ...base(), type: 'job.print', payload: {} }).success).toBe(false);
  });

  it('a cloud message cannot be accepted as coming from the agent', () => {
    const cancel = { ...base(), type: 'job.cancel', payload: { jobId: randomUUID() } };
    expect(CloudToAgent.safeParse(cancel).success).toBe(true);
    expect(AgentToCloud.safeParse(cancel).success).toBe(false);
  });

  it('heartbeats and acks are not reliable messages', () => {
    expect(RELIABLE_TYPES.has('heartbeat')).toBe(false);
    expect(RELIABLE_TYPES.has('ack')).toBe(false);
    expect(RELIABLE_TYPES.has('job.dispatch')).toBe(true);
  });

  it('a printer in config.sync may carry the uuid of its device, or not (D-130)', () => {
    const printer = { printerId: randomUUID(), name: 'Front desk', vendor: 'KYOCERA', ippUri: 'ipp://10.0.0.5/ipp/print', enabled: true };
    const sync = (p: object) => CloudToAgent.safeParse({ ...base(), type: 'config.sync', payload: { configVersion: 2, printers: [p] } }).success;
    expect(sync(printer)).toBe(true);
    expect(sync({ ...printer, deviceUuid: '4509A320-00a0-008f-00b6-002507510eca' })).toBe(true);
    expect(sync({ ...printer, deviceUuid: 'urn:uuid:4509a320-00a0-008f-00b6-002507510eca' })).toBe(false);
    expect(sync({ ...printer, deviceUuid: null })).toBe(false);
  });

  it('a job refused because the address now answers with another printer', () => {
    const msg = AgentToCloud.parse({ ...base(), type: 'job.rejected', payload: { jobId: randomUUID(), reason: 'DEVICE_MISMATCH' } });
    expect(msg.type).toBe('job.rejected');
  });
});

describe('printer discovery (D-129)', () => {
  const found = {
    uri: 'ipp://192.168.1.50:631/ipp/print',
    deviceUuid: '4509a320-00a0-008f-00b6-002507510eca',
    name: 'Kyocera front',
    makeAndModel: 'Kyocera ECOSYS M3655idn',
    host: '192.168.1.50',
    state: 'IDLE',
    acceptsPdf: true,
    color: false,
    duplex: true,
  };
  const discovered = (payload: object) => AgentToCloud.safeParse({ ...base(), type: 'printers.discovered', payload }).success;
  const answer = (printers: object[], unreachable: string[] = []) => discovered({ discoveryId: randomUUID(), printers, unreachable });

  it('the cloud asks with the probes the shop typed; both messages are reliable', () => {
    const ask = { ...base(), type: 'printers.discover', payload: { discoveryId: randomUUID(), probe: ['192.168.1.80', 'ipp://printer.local/ipp/print'] } };
    expect(CloudToAgent.parse(ask).type).toBe('printers.discover');
    expect(AgentToCloud.safeParse(ask).success).toBe(false);
    expect(RELIABLE_TYPES.has('printers.discover')).toBe(true);
    expect(RELIABLE_TYPES.has('printers.discovered')).toBe(true);
  });

  it('caps the probes', () => {
    const ask = (probe: string[]) => CloudToAgent.safeParse({ ...base(), type: 'printers.discover', payload: { discoveryId: randomUUID(), probe } }).success;
    expect(ask([])).toBe(true);
    expect(ask(Array.from({ length: PRINTER_DISCOVERY.maxProbes }, (_, i) => `10.0.0.${i}`))).toBe(true);
    expect(ask(Array.from({ length: PRINTER_DISCOVERY.maxProbes + 1 }, (_, i) => `10.0.0.${i}`))).toBe(false);
    expect(ask([''])).toBe(false);
  });

  it('accepts what a printer may leave unknown', () => {
    expect(answer([found], ['192.168.1.80'])).toBe(true);
    expect(answer([{ ...found, deviceUuid: null, makeAndModel: null, acceptsPdf: null, color: null, duplex: null, state: 'UNKNOWN' }])).toBe(true);
    expect(answer([])).toBe(true);
  });

  it('refuses text the LAN made too long or malformed, and too many printers', () => {
    expect(answer([{ ...found, name: 'x'.repeat(128) }])).toBe(false);
    expect(answer([{ ...found, name: '' }])).toBe(false);
    expect(answer([{ ...found, makeAndModel: 'x'.repeat(128) }])).toBe(false);
    expect(answer([{ ...found, uri: 'http://192.168.1.50/' }])).toBe(false);
    expect(answer([{ ...found, uri: `ipp://${'a'.repeat(250)}` }])).toBe(false);
    expect(answer([{ ...found, deviceUuid: 'not-a-uuid' }])).toBe(false);
    expect(answer([{ ...found, state: 'SLEEPING' }])).toBe(false);
    expect(answer(Array.from({ length: PRINTER_DISCOVERY.maxPrinters }, () => found))).toBe(true);
    expect(answer(Array.from({ length: PRINTER_DISCOVERY.maxPrinters + 1 }, () => found))).toBe(false);
  });

  it('the longest valid answer still fits in one 64 KiB frame', () => {
    // Worst case: every printer with the longest values, names made of 3-byte UTF-8 characters.
    const longest = {
      uri: `ipps://${'h'.repeat(240)}/p`,
      deviceUuid: found.deviceUuid,
      name: '€'.repeat(127),
      makeAndModel: '€'.repeat(127),
      host: 'h'.repeat(253),
      state: 'PROCESSING',
      acceptsPdf: null,
      color: null,
      duplex: null,
    };
    const payload = {
      discoveryId: randomUUID(),
      printers: Array.from({ length: PRINTER_DISCOVERY.maxPrinters }, () => longest),
      unreachable: Array.from({ length: PRINTER_DISCOVERY.maxProbes }, () => 'u'.repeat(255)),
    };
    const message = { ...base(), type: 'printers.discovered', payload };
    expect(AgentToCloud.safeParse(message).success).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(message))).toBeLessThan(64 * 1024);
  });
});
