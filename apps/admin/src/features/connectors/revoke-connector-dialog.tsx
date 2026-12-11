'use client';

import type { AgentResponse } from '@selfprint/api-contract';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ConfirmDialog, ConsequenceList } from '@/components/app/confirm-dialog';
import { useApi } from '@/lib/api/api-provider';
import { errorText } from '@/lib/api/error-messages';
import { queryKeys } from '@/lib/api/query-keys';
import { useShop } from '../shops/shop-context';
import { pairingCodeError, revokeConsequences, revokeSummary } from './connector-rules';

/**
 * Revoke a connector: how a shop removes one (D-118, D-155). Says first what it leaves behind; a paired one leaves
 * printers and orders, so its name is typed to confirm. Opened from its page and from its row in the list.
 */
export function RevokeConnectorDialog({ agent, open, onOpenChange }: { agent: AgentResponse; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { tenantId } = useShop();
  const api = useApi();
  const queryClient = useQueryClient();
  const paired = agent.status === 'PAIRED';

  const revoke = useMutation({
    mutationFn: () => api('revokeAgent', { params: { tenantId, agentId: agent.id } }),
    onSuccess: async (result) => {
      toast.success(revokeSummary(result));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.agents(tenantId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.printers(tenantId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.attention(tenantId) }),
      ]);
    },
    onError: (error) => toast.error(errorText(error, pairingCodeError)),
  });

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Revoke ${agent.name}?`}
      description="It stops working for good. This can't be undone."
      confirmLabel="Revoke connector"
      destructive
      {...(paired ? { requireText: agent.name } : {})}
      onConfirm={() => revoke.mutateAsync()}
    >
      <ConsequenceList items={revokeConsequences(agent)} />
    </ConfirmDialog>
  );
}
