import { ChevronRightIcon } from 'lucide-react';
import type { Route } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';

/** Where a detail page sits: "Locations & printers › Brickell › Front desk". The last part is the page itself. */
export function Breadcrumbs({ items, current }: { items: readonly { href: Route; label: string }[]; current: ReactNode }) {
  return (
    <nav aria-label="Breadcrumb" className="text-muted-foreground flex flex-wrap items-center gap-1 text-[13px]">
      {items.map((item, i) => (
        <span key={`${i}-${item.label}`} className="inline-flex items-center gap-1">
          <Link href={item.href} className="text-primary inline-flex min-h-11 items-center font-semibold underline-offset-4 hover:underline">
            {item.label}
          </Link>
          <ChevronRightIcon className="size-3.5" aria-hidden />
        </span>
      ))}
      <span aria-current="page" className="min-w-0 truncate">
        {current}
      </span>
    </nav>
  );
}
