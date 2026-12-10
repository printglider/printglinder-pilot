import type { AttentionResponse } from '@selfprint/api-contract';
import { describe, expect, it } from 'vitest';
import { attentionOrderIds, attentionTotal, needsYouNote } from './use-attention';

const empty = { count: 0, orderIds: [] };
const report: AttentionResponse = {
  awaitingDecision: { count: 12, orderIds: ['a', 'b'] },
  authorizationsExpiring: { count: 1, orderIds: ['a'] },
  settlementsFailed: empty,
  documentsStuck: { count: 1, orderIds: ['c'] },
  jobsUnacknowledged: empty,
};

describe('attention', () => {
  it('counts every item of every section, beyond the 10 ids each one lists', () => {
    expect(attentionTotal(report)).toBe(14);
    expect(attentionTotal({ ...report, awaitingDecision: empty, authorizationsExpiring: empty, documentsStuck: empty })).toBe(0);
  });

  it('loads each order once, even when it is in two sections', () => {
    expect(attentionOrderIds(report)).toEqual(['a', 'b', 'c']);
  });

  it('says under the number what waits: decisions first', () => {
    const none = { awaitingDecision: empty, authorizationsExpiring: empty, settlementsFailed: empty, documentsStuck: empty, jobsUnacknowledged: empty };
    expect(needsYouNote(none)).toBe('Nothing waits for you');
    expect(needsYouNote({ ...none, awaitingDecision: { count: 1, orderIds: ['a'] } })).toBe('order waits for your decision');
    expect(needsYouNote({ ...none, awaitingDecision: { count: 2, orderIds: ['a', 'b'] } })).toBe('orders wait for your decision');
    expect(needsYouNote({ ...none, documentsStuck: { count: 1, orderIds: ['c'] } })).toBe('thing to look at below');
    expect(needsYouNote(report)).toBe('12 to decide, 2 to look at');
  });
});
