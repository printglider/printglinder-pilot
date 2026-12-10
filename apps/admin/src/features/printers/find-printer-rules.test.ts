import { describe, expect, it } from 'vitest';
import { activeFinderMode, defaultFinderMode, FINDER_MODES, finderModeBlocker, type FinderMode } from './find-printer-rules';

const online = { name: 'Front PC', kind: 'online' } as const;
const offline = { name: 'Front PC', kind: 'offline' } as const;
const waiting = { name: 'Front PC', kind: 'waiting' } as const;
const LINK_MODES: readonly FinderMode[] = ['network', 'ip', 'address'];

describe('finderModeBlocker (D-153)', () => {
  it('opens every way with the connector online', () => {
    for (const mode of FINDER_MODES) expect(finderModeBlocker(mode, online)).toBeNull();
  });

  it('keeps the typed address open while the PC is off or not paired, and closes the search and the check', () => {
    expect(finderModeBlocker('address', offline)).toBeNull();
    expect(finderModeBlocker('address', waiting)).toBeNull();
    expect(finderModeBlocker('network', offline)).toMatch(/Front PC is offline/);
    expect(finderModeBlocker('ip', waiting)).toBe('Pair Front PC first.');
  });

  it('only leaves "later" without a connector', () => {
    expect(finderModeBlocker('later', null)).toBeNull();
    for (const mode of LINK_MODES) expect(finderModeBlocker(mode, null)).toMatch(/Set up a connector/);
  });
});

describe('defaultFinderMode and activeFinderMode', () => {
  it('opens with a search when it can, else a typed address, else later', () => {
    expect(defaultFinderMode(FINDER_MODES, online)).toBe('network');
    expect(defaultFinderMode(FINDER_MODES, offline)).toBe('address');
    expect(defaultFinderMode(FINDER_MODES, null)).toBe('later');
    expect(defaultFinderMode(LINK_MODES, null)).toBeNull();
  });

  it('keeps the way chosen while it is open, and falls back when it closes', () => {
    expect(activeFinderMode('ip', FINDER_MODES, online)).toBe('ip');
    expect(activeFinderMode('ip', FINDER_MODES, offline)).toBe('address');
    expect(activeFinderMode('later', LINK_MODES, online)).toBe('network');
    expect(activeFinderMode(null, FINDER_MODES, waiting)).toBe('address');
  });
});
