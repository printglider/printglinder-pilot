import { describe, expect, it } from 'vitest';
import { locationLine } from './location-text';

describe('locationLine', () => {
  it('puts the address, the county of the sales tax and the time zone in one line', () => {
    const location = { address: '1 Main St', city: 'Miami', state: 'FL', zip: '33131', county: 'Miami-Dade', timezone: 'America/New_York' };
    expect(locationLine(location)).toBe('1 Main St, Miami, FL 33131 (Miami-Dade County), Eastern time');
  });
});
