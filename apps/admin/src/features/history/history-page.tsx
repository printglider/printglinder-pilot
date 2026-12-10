'use client';

import { DownloadIcon, ReceiptTextIcon, SearchIcon, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { PageHeader } from '@/components/app/page-header';
import { HistoryTray } from '@/components/art/scenes';
import { Button } from '@/components/ui/button';
import { shopPath } from '@/lib/routes';
import { useShop } from '../shops/shop-context';

/** What the history will let the shop do, once the API lists orders. */
const COMING: readonly { icon: LucideIcon; title: string; text: string }[] = [
  { icon: SearchIcon, title: 'Find any order', text: 'By date, location, printer or status.' },
  { icon: ReceiptTextIcon, title: 'See what happened', text: 'Each step, from payment to the last page.' },
  { icon: DownloadIcon, title: 'Export to CSV', text: 'For your bookkeeping, one row per order.' },
];

/**
 * Pilot: the History tab is in the menu from day one, empty on purpose. The API has no order list yet (only one
 * order by id, and the attention report), so the page says what is coming and where today's orders are.
 */
export function HistoryPage() {
  const { tenantId } = useShop();
  return (
    <>
      <PageHeader title="History" description="Every order your printers take, and what happened to its money." />
      <section aria-labelledby="history-empty" className="flex flex-1 flex-col justify-center gap-10 py-6">
        <div className="flex flex-wrap items-center justify-center gap-x-14 gap-y-6">
          <HistoryTray />
          <div className="flex max-w-[460px] flex-col items-start gap-3.5">
            <h2 id="history-empty" className="title text-[28px]">
              Order history is on its way
            </h2>
            <p className="text-ink-soft text-base">
              Soon every order will show up here: when it came in, which printer took it, how many sides came out and whether the
              customer paid.
            </p>
            <Button asChild variant="outline">
              <Link href={shopPath(tenantId)}>Orders that need you are in Overview</Link>
            </Button>
          </div>
        </div>
        <ul className="border-border mx-auto flex w-full max-w-[960px] flex-wrap gap-x-10 gap-y-6 border-t pt-7">
          {COMING.map(({ icon: Icon, title, text }) => (
            <li key={title} className="text-ink-soft flex flex-[1_1_220px] items-start gap-3">
              <Icon className="text-primary mt-px size-[22px] shrink-0" strokeWidth={1.8} aria-hidden />
              <span>
                <strong className="text-foreground block font-semibold">{title}</strong>
                {text}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
