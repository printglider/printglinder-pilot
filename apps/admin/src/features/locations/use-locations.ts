'use client';

import { useQuery } from '@tanstack/react-query';
import { useApi } from '@/lib/api/api-provider';
import { queryKeys } from '@/lib/api/query-keys';

/** The shop's locations: the Locations page, and the location pickers of printers and connectors. */
export function useLocations(tenantId: string) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.locations(tenantId),
    queryFn: ({ signal }) => api('listLocations', { params: { tenantId }, signal }),
  });
}
