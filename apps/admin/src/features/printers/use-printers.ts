'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useApi } from '@/lib/api/api-provider';
import { queryKeys } from '@/lib/api/query-keys';

export function usePrinters(tenantId: string) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.printers(tenantId),
    queryFn: ({ signal }) => api('listPrinters', { params: { tenantId }, signal }),
  });
}

export function usePrinter(tenantId: string, printerId: string) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.printer(tenantId, printerId),
    queryFn: ({ signal }) => api('getPrinter', { params: { tenantId, printerId }, signal }),
  });
}

/**
 * After a printer changes: its list, its page, the connectors (they list their printers) and their searches
 * (`linkedPrinter` of each device found) may show something else now.
 */
export function useRefreshPrinters(tenantId: string) {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.printers(tenantId) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.agents(tenantId) }),
    ]);
}
