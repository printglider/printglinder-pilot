'use client';

import type { PrinterDiscoveryResponse } from '@selfprint/api-contract';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { useApi } from '@/lib/api/api-provider';
import { isApiRequestError } from '@/lib/api/client';
import { errorText } from '@/lib/api/error-messages';
import { queryKeys } from '@/lib/api/query-keys';
import { discoveryError, discoveryRefetchInterval } from './connector-rules';

/**
 * A connector's last printer search (D-132). `null`: it never searched (404 DISCOVERY_NOT_FOUND), which is not an
 * error for this page: it shows the button. Polled every 2 s while PENDING, and not at all after that.
 */
export function useDiscovery(tenantId: string, agentId: string) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.discovery(tenantId, agentId),
    queryFn: async ({ signal }): Promise<PrinterDiscoveryResponse | null> => {
      try {
        return await api('getPrinterDiscovery', { params: { tenantId, agentId }, signal });
      } catch (error) {
        if (isApiRequestError(error) && error.code === 'DISCOVERY_NOT_FOUND') return null;
        throw error;
      }
    },
    refetchInterval: (query) => discoveryRefetchInterval(query.state.data ?? undefined),
  });
}

/**
 * Starts a search (POST, D-132), from the connector list or its page. The 202 is the search itself, so it goes
 * straight into the cache of `useDiscovery`, which polls it from there. A connector that turned out offline or
 * revoked refreshes the list, so its button disables itself.
 */
export function useStartDiscovery(tenantId: string, agentId: string) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (probe: string[]) => api('requestPrinterDiscovery', { params: { tenantId, agentId }, body: { probe } }),
    onSuccess: (result) => queryClient.setQueryData(queryKeys.discovery(tenantId, agentId), result),
    onError: async (error) => {
      toast.error(errorText(error, discoveryError));
      if (isApiRequestError(error) && (error.code === 'AGENT_OFFLINE' || error.code === 'AGENT_REVOKED')) {
        await queryClient.invalidateQueries({ queryKey: queryKeys.agents(tenantId) });
      }
    },
  });
}

/**
 * A search started from this screen: the connector keeps only its last search (D-133), and another screen (or the
 * same dialog in another mode) may have started it. This shows a search only once this screen asked for it, and
 * only that one. `run` starts it: the whole network with no addresses, or only what is typed.
 */
export function useStartedSearch(tenantId: string, agentId: string) {
  const discovery = useDiscovery(tenantId, agentId);
  const start = useStartDiscovery(tenantId, agentId);
  const [startedId, setStartedId] = useState<string | null>(null);
  const search = discovery.data && discovery.data.discoveryId === startedId ? discovery.data : null;
  return {
    search,
    busy: start.isPending || search?.status === 'PENDING',
    run: (probe: string[]) => start.mutate(probe, { onSuccess: (result) => setStartedId(result.discoveryId) }),
    /** Forget it, as when the address typed changes: what it found was for the old one. */
    reset: () => setStartedId(null),
  };
}
