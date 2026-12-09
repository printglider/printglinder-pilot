'use client';

import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { API_URL, CHECK_CONTRACT } from '../config';
import { useAdminSession } from '../auth';
import { createApiClient, isApiRequestError, type ApiCall } from './client';

const ApiContext = createContext<ApiCall | null>(null);

/** The typed API call bound to the current login (D-136). */
export function useApi(): ApiCall {
  const api = useContext(ApiContext);
  if (!api) throw new Error('useApi must be used inside <ApiProvider>');
  return api;
}

/** Retries only what may work a second later: no answer, or a 5xx. A 4xx will answer the same. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (failureCount >= 2) return false;
  return isApiRequestError(error) && (error.status === 0 || error.status >= 500);
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { staleTime: 10_000, retry: shouldRetry },
      mutations: { retry: false },
    },
  });
}

/** Signing out empties the cache: the next person at the shop's PC must not see the previous one's data. */
function ClearCacheOnSignOut() {
  const { status } = useAdminSession();
  const queryClient = useQueryClient();
  useEffect(() => {
    if (status === 'signed-out') queryClient.clear();
  }, [status, queryClient]);
  return null;
}

export function ApiProvider({ children }: { children: ReactNode }) {
  const { getToken, signOut } = useAdminSession();
  const [queryClient] = useState(createQueryClient);
  const api = useMemo(
    () => createApiClient({ baseUrl: API_URL, getToken, onUnauthorized: signOut, checkContract: CHECK_CONTRACT }),
    [getToken, signOut],
  );

  return (
    <QueryClientProvider client={queryClient}>
      <ApiContext.Provider value={api}>
        <ClearCacheOnSignOut />
        {children}
      </ApiContext.Provider>
    </QueryClientProvider>
  );
}
