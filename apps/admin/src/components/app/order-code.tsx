import type { Route } from 'next';
import Link from 'next/link';
import { cn } from '@/lib/utils';

const TICKET =
  'border-idle bg-background inline-flex h-[30px] items-center rounded-md border border-dashed px-2.5 font-mono text-sm font-semibold tracking-[0.04em]';

/** An order's short code as a ticket stub: the code the customer sees on their phone. A link when it opens the order. */
export function OrderCode({ code, href }: { code: string; href?: Route }) {
  if (!href) return <span className={TICKET}>{code}</span>;
  return (
    <Link href={href} aria-label={`Order ${code}`} className={cn(TICKET, 'hover:border-primary hover:text-primary transition-colors')}>
      {code}
    </Link>
  );
}
