'use client';

import type { PrinterResponse } from '@selfprint/api-contract';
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

export function usePrinter(tenantId: string, printerId: string, { refreshWhile }: { refreshWhile?: (printer: PrinterResponse) => boolean } = {}) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.printer(tenantId, printerId),
    queryFn: ({ signal }) => api('getPrinter', { params: { tenantId, printerId }, signal }),
    // Asked again every few seconds while `refreshWhile` holds: a printer just linked, until its connector reports it.
    refetchInterval: refreshWhile ? (query) => (query.state.data && refreshWhile(query.state.data) ? 5_000 : false) : false,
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
