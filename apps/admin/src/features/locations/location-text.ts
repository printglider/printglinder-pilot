import type { LocationResponse } from '@selfprint/api-contract';
import { timeZoneLabel } from '@/lib/time-zones';

/** A location in one line: "1 Main St, Miami, FL 33131 (Miami-Dade County), Eastern time". */
export function locationLine(location: Pick<LocationResponse, 'address' | 'city' | 'state' | 'zip' | 'county' | 'timezone'>): string {
  return `${location.address}, ${location.city}, ${location.state} ${location.zip} (${location.county} County), ${timeZoneLabel(location.timezone)}`;
}
