'use client';

import type { AdminOrderResponse, ResolutionAction } from '@selfprint/api-contract';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { RotateCcwIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { useApi } from '@/lib/api/api-provider';
import { isApiRequestError } from '@/lib/api/client';
import { errorText } from '@/lib/api/error-messages';
import { queryKeys } from '@/lib/api/query-keys';
import { cn } from '@/lib/utils';
import { useShop } from '../shops/shop-context';
import { availableResolutions, decisionText, resolveOrderError, staleOrderAfter } from './resolution';

/** The buttons in reading order: print again, charge (the main one), release. */
const ACTION_ORDER: readonly ResolutionAction[] = ['REPRINT', 'CAPTURE', 'VOID'];

const START_VARIANT: Record<ResolutionAction, 'outline' | 'default' | 'ghost'> = { REPRINT: 'outline', CAPTURE: 'default', VOID: 'ghost' };

/**
 * Charge, release or print again (D-113), confirmed in place: the button turns into the question, with the amount
 * and whether it can be undone, so no money moves in one click. Any member decides, OWNER or STAFF (D-115).
 */
export function OrderDecision({ order, className }: { order: AdminOrderResponse; className?: string }) {
  const { tenantId } = useShop();
  const api = useApi();
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState<ResolutionAction | null>(null);
  const questionRef = useRef<HTMLParagraphElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const backToActions = useRef(false);
  const available = availableResolutions(order);
  const actions = ACTION_ORDER.filter((action) => available.includes(action));

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.order(tenantId, order.id) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.attention(tenantId) }),
    ]);

  const resolve = useMutation({
    mutationFn: (action: ResolutionAction) => api('resolveOrder', { params: { tenantId, orderId: order.id }, body: { action } }),
    onSuccess: async (_result, action) => {
      toast.success(decisionText(action, order).done);
      setAsking(null);
      await refresh();
    },
    onError: async (error) => {
      toast.error(errorText(error, resolveOrderError));
      // The order changed under the screen: close the question and show it as it is now.
      if (isApiRequestError(error) && staleOrderAfter(error.code)) {
        setAsking(null);
        await refresh();
      }
    },
  });

  // Keyboard and screen readers follow the question in, and go back to the buttons after Cancel.
  useEffect(() => {
    if (asking) {
      questionRef.current?.focus();
    } else if (backToActions.current) {
      backToActions.current = false;
      actionsRef.current?.querySelector('button')?.focus();
    }
  }, [asking]);

  if (actions.length === 0) return null;

  if (asking) {
    const text = decisionText(asking, order);
    return (
      <div className={cn('flex flex-wrap items-center gap-2', className)}>
        <p ref={questionRef} tabIndex={-1} className="basis-full font-semibold outline-none">
          {text.question}
        </p>
        <Button variant={asking === 'VOID' ? 'destructive' : 'default'} disabled={resolve.isPending} onClick={() => resolve.mutate(asking)}>
          {resolve.isPending ? 'Working…' : text.confirm}
        </Button>
        <Button
          variant="ghost"
          disabled={resolve.isPending}
          onClick={() => {
            backToActions.current = true;
            setAsking(null);
          }}
        >
          Cancel
        </Button>
      </div>
    );
  }

  return (
    <div ref={actionsRef} className={cn('flex flex-wrap items-center gap-2', className)}>
      {actions.map((action) => (
        <Button key={action} variant={START_VARIANT[action]} onClick={() => setAsking(action)}>
          {action === 'REPRINT' ? <RotateCcwIcon aria-hidden /> : null}
          {decisionText(action, order).label}
        </Button>
      ))}
    </div>
  );
}
