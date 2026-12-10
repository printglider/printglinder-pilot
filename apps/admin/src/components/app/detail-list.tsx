import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** Labels and their values in two columns, split by hairlines: the details of a printer, a connector or an order. */
export function DetailList({ children, className }: { children: ReactNode; className?: string }) {
  return <dl className={cn('border-border grid grid-cols-[minmax(7.5rem,max-content)_minmax(0,1fr)] gap-x-8 border-t', className)}>{children}</dl>;
}

export function DetailItem({ term, children }: { term: ReactNode; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground border-hairline border-b py-3">{term}</dt>
      <dd className="border-hairline flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 border-b py-3 [overflow-wrap:anywhere]">{children}</dd>
    </>
  );
}
