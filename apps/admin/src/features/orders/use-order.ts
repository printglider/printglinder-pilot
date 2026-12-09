'use client';

import type { AdminOrderResponse } from '@selfprint/api-contract';
import { useQueries, useQuery, type UseQueryOptions } from '@tanstack/react-query';
import type { ApiCall } from '@/lib/api/client';
import { useApi } from '@/lib/api/api-provider';
import { queryKeys } from '@/lib/api/query-keys';

function orderQuery(api: ApiCall, tenantId: string, orderId: string): UseQueryOptions<AdminOrderResponse> {
  return {
    queryKey: queryKeys.order(tenantId, orderId),
    queryFn: ({ signal }) => api('getAdminOrder', { params: { tenantId, orderId }, signal }),
  };
}

/** One order with its payment, print attempts and history (GET …/orders/:orderId). */
export function useAdminOrder(tenantId: string, orderId: string) {
  const api = useApi();
  return useQuery(orderQuery(api, tenantId, orderId));
}

/**
 * The orders of the attention list, one request each (D-140). The report only gives ids (D-114), at most 10 per
 * section; the detail is cached, so opening an order afterwards is instant.
 */
export function useAdminOrders(tenantId: string, orderIds: readonly string[]) {
  const api = useApi();
  return useQueries({ queries: orderIds.map((orderId) => orderQuery(api, tenantId, orderId)) });
}
