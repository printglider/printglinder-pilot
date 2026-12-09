'use client';

import { useQuery } from '@tanstack/react-query';
import { useApi } from '@/lib/api/api-provider';
import { queryKeys } from '@/lib/api/query-keys';
import { useAdminSession } from '@/lib/auth';

/** The logged-in person and their shops (GET /admin/me, D-112). Asked once per session; the shop pages reuse it. */
export function useMe() {
  const api = useApi();
  const { status } = useAdminSession();
  return useQuery({
    queryKey: queryKeys.me,
    queryFn: ({ signal }) => api('getAdminMe', { signal }),
    enabled: status === 'signed-in',
    staleTime: 5 * 60_000,
  });
}
