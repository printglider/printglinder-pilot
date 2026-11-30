import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AgentToCloud, CloudToAgent, RELIABLE_TYPES } from './messages.ts';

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
});
