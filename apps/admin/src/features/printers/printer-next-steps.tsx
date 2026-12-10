'use client';

import type { PrinterResponse } from '@selfprint/api-contract';
import { CheckIcon, LinkIcon, PrinterIcon, QrCodeIcon, TagIcon } from 'lucide-react';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { printerPath } from '@/lib/routes';
import { useNow } from '@/lib/use-now';
import { cn } from '@/lib/utils';
import { useShop } from '../shops/shop-context';
import { LinkPrinterDialog } from './link-printer-dialog';
import { PriceCell } from './price-cell';
import { PricesDialog } from './prices-dialog';
import { addressHost } from './printer-address';
import { usePrinterPower } from './printer-power';
import { nextSetupStep, testPageBlocker, waitingForFirstReport } from './printer-rules';
import { QrStickerDialog } from './qr-sticker';
import { TestPageDialog } from './test-page-dialog';
import { usePrinter } from './use-printers';

type StepDialog = 'link' | 'prices' | 'test' | 'qr';

/**
 * What a printer just added still needs to take orders, in order (D-153): the link to the real printer, its prices,
 * a test page and its QR sticker. Each step opens its own dialog over this one, and the list follows the printer as
 * it changes: a step done shows as done, and the next one is the button that stands out.
 */
export function PrinterNextSteps({ printer: added, onDone }: { printer: PrinterResponse; onDone: () => void }) {
  const { tenantId } = useShop();
  const now = useNow(10_000);
  const live = usePrinter(tenantId, added.id, { refreshWhile: (printer) => waitingForFirstReport(printer, Date.now()) });
  const printer = live.data ?? added;
  const [dialog, setDialog] = useState<StepDialog | null>(null);
  const power = usePrinterPower(printer, { onAddPrices: () => setDialog('prices') });
  const next = nextSetupStep(printer);
  const hasPrices = printer.prices.length > 0;
  const blocker = testPageBlocker(printer);
  // Just linked and not reported yet: "offline" means "wait a minute", not "check the PC".
  const testNote =
    blocker && printer.enabled && waitingForFirstReport(printer, now) ? 'Its connector reports it in a minute or so. Then you can print it.' : blocker;
  const openOnly = (which: StepDialog) => (open: boolean) => setDialog((current) => (open ? which : current === which ? null : current));
  const variant = (step: ReturnType<typeof nextSetupStep>) => (next === step ? 'default' : 'outline');

  return (
    <>
      <ol className="divide-hairline border-hairline divide-y border-y">
        <Step
          n={1}
          done={printer.linked}
          title="Link it to the printer at the shop"
          detail={
            printer.linked && printer.agent ? (
              <>
                Prints to <span className="font-mono">{addressHost(printer.ippUri)}</span> through {printer.agent.name}.
              </>
            ) : (
              "Orders reach it through the location's connector."
            )
          }
          action={
            printer.linked ? null : (
              <Button size="sm" variant={variant('link')} onClick={() => setDialog('link')}>
                <LinkIcon aria-hidden />
                Link printer
              </Button>
            )
          }
        />
        <Step
          n={2}
          done={hasPrices}
          title="Set its prices"
          detail={hasPrices ? <PriceCell printer={printer} onAdd={null} /> : 'A price per printed side, for each paper size and color.'}
          action={
            <Button size="sm" variant={variant('prices')} onClick={() => setDialog('prices')}>
              <TagIcon aria-hidden />
              {hasPrices ? 'Edit prices' : 'Add prices'}
            </Button>
          }
        />
        <Step
          n={3}
          title="Print a test page"
          detail={testNote ?? 'It prints like a customer order, so you can check the paper and the price. You aren’t charged.'}
          action={
            <Button size="sm" variant={blocker ? 'outline' : variant('test')} disabled={blocker !== null} onClick={() => setDialog('test')}>
              <PrinterIcon aria-hidden />
              Print test page
            </Button>
          }
        />
        <Step
          n={4}
          title="Put up its QR sticker"
          detail="Customers scan it to send their files to this printer."
          action={
            <Button size="sm" variant="outline" onClick={() => setDialog('qr')}>
              <QrCodeIcon aria-hidden />
              Print or download
            </Button>
          }
        />
      </ol>
      <DialogFooter>
        <Button asChild variant="ghost" className="sm:mr-auto">
          <Link href={printerPath(tenantId, printer.id)}>Open printer</Link>
        </Button>
        <Button onClick={onDone}>Done</Button>
      </DialogFooter>

      <LinkPrinterDialog printer={printer} open={dialog === 'link'} onOpenChange={openOnly('link')} />
      <PricesDialog printer={printer} open={dialog === 'prices'} onOpenChange={openOnly('prices')} />
      <TestPageDialog printer={printer} power={power} open={dialog === 'test'} onOpenChange={openOnly('test')} />
      <QrStickerDialog printer={printer} open={dialog === 'qr'} onOpenChange={openOnly('qr')} />
      {power.dialogs}
    </>
  );
}

function Step({ n, done = false, title, detail, action }: { n: number; done?: boolean; title: string; detail: ReactNode; action: ReactNode }) {
  return (
    <li className="flex flex-wrap items-start gap-x-3 gap-y-2 py-3.5">
      <span
        aria-hidden
        className={cn(
          'mt-px grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold tabular-nums',
          done ? 'bg-success/15 text-success-foreground' : 'bg-secondary text-ink-soft',
        )}
      >
        {done ? <CheckIcon className="size-3.5" /> : n}
      </span>
      <div className="grid min-w-0 flex-[1_1_16rem] gap-1">
        <span className="font-semibold">
          {title}
          {done ? <span className="sr-only"> (done)</span> : null}
        </span>
        <div className="text-muted-foreground text-[13px]">{detail}</div>
      </div>
      {action ? <div className="ml-9 shrink-0 sm:ml-0">{action}</div> : null}
    </li>
  );
}
