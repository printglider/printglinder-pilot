import type * as React from 'react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

/** A dollars field: the "$" drawn inside, the amount typed as text ("0.15") and read without floats (prices.ts). */
export function MoneyInput({ className, ...props }: React.ComponentProps<typeof Input>) {
  return (
    <span className="relative block">
      <span aria-hidden className="text-muted-foreground pointer-events-none absolute inset-y-0 left-3 flex items-center">
        $
      </span>
      <Input inputMode="decimal" autoComplete="off" className={cn('pl-6 tabular-nums', className)} {...props} />
    </span>
  );
}
