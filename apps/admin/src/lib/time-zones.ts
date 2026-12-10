/**
 * The US time zones a shop picks from, as IANA ids (the contract checks the id: any IANA zone is valid). Arizona
 * keeps standard time all year, so it is its own choice.
 */
export const US_TIME_ZONES: readonly { readonly value: string; readonly label: string }[] = [
  { value: 'America/New_York', label: 'Eastern' },
  { value: 'America/Chicago', label: 'Central' },
  { value: 'America/Denver', label: 'Mountain' },
  { value: 'America/Phoenix', label: 'Arizona' },
  { value: 'America/Los_Angeles', label: 'Pacific' },
  { value: 'America/Anchorage', label: 'Alaska' },
  { value: 'Pacific/Honolulu', label: 'Hawaii' },
];

/** The picker's options: the US zones, plus the location's own zone when it is another one, kept as it is. */
export function timeZoneOptions(current: string | undefined): { value: string; label: string }[] {
  const options = [...US_TIME_ZONES];
  if (current && !options.some((option) => option.value === current)) options.push({ value: current, label: current });
  return options;
}

/** "Eastern time"; another zone by its IANA id. */
export function timeZoneLabel(zone: string): string {
  const known = US_TIME_ZONES.find((option) => option.value === zone);
  return known ? `${known.label} time` : zone;
}
