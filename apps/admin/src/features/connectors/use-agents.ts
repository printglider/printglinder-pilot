'use client';

import { useQuery } from '@tanstack/react-query';
import { useApi } from '@/lib/api/api-provider';
import { queryKeys } from '@/lib/api/query-keys';

/**
 * The shop's connectors with `online` (D-132). Refreshed every 30 s while a page shows them, so the "Find printers"
 * button follows the connector being turned on or off; every few seconds while a pairing code is on screen
 * (`refreshMs`), so the dialog says "paired" right after the code is pasted.
 */
export function useAgents(tenantId: string, refreshMs = 30_000) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.agents(tenantId),
    queryFn: ({ signal }) => api('listAgents', { params: { tenantId }, signal }),
    refetchInterval: refreshMs,
  });
}
