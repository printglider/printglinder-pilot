'use client';

import type { AttentionResponse } from '@selfprint/api-contract';
import { useQuery } from '@tanstack/react-query';
import { useApi } from '@/lib/api/api-provider';
import { queryKeys } from '@/lib/api/query-keys';

/**
 * What needs a person in this shop (GET …/attention, D-114). It replaces the emails of the MVP (D-128), so it
 * refreshes on its own while the panel is open, and when the window gets the focus back (D-140).
 */
export const ATTENTION_REFRESH_MS = 30_000;

export function useAttention(tenantId: string) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.attention(tenantId),
    queryFn: ({ signal }) => api('getAttention', { params: { tenantId }, signal }),
    refetchInterval: ATTENTION_REFRESH_MS,
  });
}

export const ATTENTION_SECTIONS = [
  'awaitingDecision',
  'authorizationsExpiring',
  'settlementsFailed',
  'documentsStuck',
  'jobsUnacknowledged',
] as const satisfies readonly (keyof AttentionResponse)[];

/** The number on the menu: every item of every section. An order in two sections counts twice: two things to do. */
export function attentionTotal(report: AttentionResponse): number {
  return ATTENTION_SECTIONS.reduce((sum, section) => sum + report[section].count, 0);
}

/** Each order once, in section order: the order details to load for the list. */
export function attentionOrderIds(report: AttentionResponse): string[] {
  return [...new Set(ATTENTION_SECTIONS.flatMap((section) => report[section].orderIds))];
}

/**
 * The line under the "Needs you" number of the overview. Decisions first: they hold a customer's money.
 * "orders wait for your decision", "1 to decide, 2 to look at", "Nothing waits for you".
 */
export function needsYouNote(report: AttentionResponse): string {
  const total = attentionTotal(report);
  const decisions = report.awaitingDecision.count;
  const others = total - decisions;
  if (total === 0) return 'Nothing waits for you';
  if (others === 0) return decisions === 1 ? 'order waits for your decision' : 'orders wait for your decision';
  if (decisions === 0) return others === 1 ? 'thing to look at below' : 'things to look at below';
  return `${decisions} to decide, ${others} to look at`;
}
