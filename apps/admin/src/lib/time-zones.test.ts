import { describe, expect, it } from 'vitest';
import { timeZoneLabel, timeZoneOptions, US_TIME_ZONES } from './time-zones';

describe('time zones', () => {
  it('offers the US zones and keeps a location in another zone as it is', () => {
    expect(timeZoneOptions('America/Chicago')).toHaveLength(US_TIME_ZONES.length);
    expect(timeZoneOptions(undefined)).toHaveLength(US_TIME_ZONES.length);
    expect(timeZoneOptions('America/Detroit').at(-1)).toEqual({ value: 'America/Detroit', label: 'America/Detroit' });
  });

  it('names a zone in words', () => {
    expect(timeZoneLabel('America/New_York')).toBe('Eastern time');
    expect(timeZoneLabel('America/Phoenix')).toBe('Arizona time');
    expect(timeZoneLabel('America/Detroit')).toBe('America/Detroit');
  });
});
