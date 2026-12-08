import { describe, expect, it } from 'vitest';
import { nextJobState, type AgentJobReport } from './job-state.js';

const accepted: AgentJobReport = { type: 'job.accepted' };
const submitted: AgentJobReport = { type: 'job.progress', state: 'SUBMITTED', ippJobId: 7, impressionsCompleted: null };
const printing: AgentJobReport = { type: 'job.progress', state: 'PRINTING', ippJobId: 7, impressionsCompleted: 1 };
const completed: AgentJobReport = { type: 'job.completed', ippJobId: 7, impressionsCompleted: 3 };
const unknown: AgentJobReport = { type: 'job.failed', outcome: 'UNKNOWN', impressionsCompleted: null, errorCode: 'timeout' };
const notPrinted: AgentJobReport = { type: 'job.failed', outcome: 'NOT_PRINTED', impressionsCompleted: 0, errorCode: 'media-jam' };

describe('nextJobState', () => {
  it('follows the normal path', () => {
    expect(nextJobState('DISPATCHED', accepted)).toBe('RECEIVED');
    expect(nextJobState('RECEIVED', submitted)).toBe('SUBMITTED');
    expect(nextJobState('SUBMITTED', printing)).toBe('PRINTING');
    expect(nextJobState('PRINTING', completed)).toBe('DONE');
  });

  it('lets a fast printer skip steps', () => {
    expect(nextJobState('DISPATCHED', completed)).toBe('DONE');
  });

  it('ignores duplicates and late progress', () => {
    expect(nextJobState('RECEIVED', accepted)).toBeNull();
    expect(nextJobState('PRINTING', submitted)).toBeNull();
  });

  it('never leaves a final state', () => {
    expect(nextJobState('DONE', unknown)).toBeNull();
    expect(nextJobState('REJECTED', completed)).toBeNull();
  });

  it('keeps "unknown" apart from "not printed"', () => {
    expect(nextJobState('SUBMITTED', unknown)).toBe('UNKNOWN');
    expect(nextJobState('SUBMITTED', notPrinted)).toBe('FAILED');
  });
});
