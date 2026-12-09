'use client';

import type { ReactNode } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useCanManage } from '@/features/shops/shop-context';

export const OWNER_ONLY_TEXT = "Only the shop's owner can do this.";

/**
 * An OWNER action (D-115, D-141). For STAFF it is shown disabled, with the reason on hover or keyboard focus: they
 * learn it exists and whom to ask. The API's 403 OWNER_ONLY stays as the real guard.
 * The wrapper span keeps the tooltip working: a disabled button gets no pointer events.
 */
export function OwnerOnly({ children }: { children: (allowed: boolean) => ReactNode }) {
  const canManage = useCanManage();
  if (canManage) return children(true);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="inline-flex w-fit rounded-md">
          {children(false)}
        </span>
      </TooltipTrigger>
      <TooltipContent>{OWNER_ONLY_TEXT}</TooltipContent>
    </Tooltip>
  );
}
