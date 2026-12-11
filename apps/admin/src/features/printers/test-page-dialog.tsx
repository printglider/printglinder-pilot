'use client';

import type { PrinterResponse } from '@selfprint/api-contract';
import { PrinterIcon } from 'lucide-react';
import { useState } from 'react';
import { TestPrinter, type FeedStage } from '@/components/art/scenes';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useApi } from '@/lib/api/api-provider';
import { formatCents } from '@/lib/format';
import { COLOR_MODE_LABEL, PAPER_SIZE_LABEL } from '@/lib/labels';
import { cn } from '@/lib/utils';
import { useShop } from '../shops/shop-context';
import type { PrinterPower } from './printer-power';
import { PrinterReports } from './printer-reports';
import { printerReadiness, priceOf, testPageBlocker, testPageChoices, testPageReports, type TestPageChoice } from './printer-rules';
import { runTestPage, TEST_PAGE_STEPS, type TestPageOutcome } from './test-page';

const choiceKey = (choice: TestPageChoice) => `${choice.paperSize}/${choice.colorMode}`;

/**
 * Pilot: print one page exactly like a customer order (D-148), to check the paper and the price. The dialog offers
 * the paper sizes and colors with a price, draws the sheet coming out, and follows the four steps of the order.
 * A printer that is off can be turned on from here (OWNER).
 */
export function TestPageDialog({
  printer,
  power,
  open,
  onOpenChange,
}: {
  printer: PrinterResponse;
  power: PrinterPower;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [running, setRunning] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(next) => !running && onOpenChange(next)}>
      <DialogContent className="sm:max-w-[720px]" onInteractOutside={(event) => running && event.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Print a test page</DialogTitle>
          <DialogDescription>Prints one page exactly like a customer order, so you can check the paper and the price. You aren&apos;t charged.</DialogDescription>
        </DialogHeader>
        {open ? <TestPageBody printer={printer} power={power} running={running} onRunning={setRunning} onClose={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function TestPageBody({
  printer,
  power,
  running,
  onRunning,
  onClose,
}: {
  printer: PrinterResponse;
  power: PrinterPower;
  running: boolean;
  onRunning: (running: boolean) => void;
  onClose: () => void;
}) {
  const { tenantId, name: shopName } = useShop();
  const api = useApi();
  const choices = testPageChoices(printer);
  const [picked, setPicked] = useState<string | null>(null);
  const [step, setStep] = useState<number | null>(null);
  const [outcome, setOutcome] = useState<TestPageOutcome | null>(null);
  const choice = choices.find((c) => choiceKey(c) === picked) ?? choices[0];
  const blocker = testPageBlocker(printer);
  const reports = testPageReports(printer);

  if (!printer.enabled) {
    return (
      <>
        <p>{printer.name} is off. Turn it on to print a test page.</p>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button onClick={() => power.request(true)} disabled={power.pending}>
            {power.pending ? 'Turning on…' : 'Turn on'}
          </Button>
        </DialogFooter>
      </>
    );
  }

  async function start() {
    if (!choice) return;
    onRunning(true);
    setOutcome(null);
    const result = await runTestPage({ api, tenantId, printer, shopName, choice, onStep: setStep });
    setOutcome(result);
    setStep(null);
    onRunning(false);
  }

  const stage: FeedStage = running && step === TEST_PAGE_STEPS.length - 1 ? 'printing' : outcome?.printed ? 'done' : 'idle';

  return (
    <>
      <div className="grid gap-6 sm:grid-cols-[minmax(0,1fr)_240px]">
        <fieldset className="grid content-start gap-2" disabled={running || blocker !== null}>
          <legend className="mb-2 text-[13px] font-semibold">Paper and color</legend>
          {blocker ? <p className="text-warning-foreground text-sm">{blocker}</p> : null}
          {reports.length > 0 ? (
            <div className="grid gap-1.5 text-sm">
              <p className="text-warning-foreground">It can print, but the printer reports:</p>
              <PrinterReports reports={reports} />
            </div>
          ) : null}
          {choices.map((c) => {
            const selected = choice !== undefined && choiceKey(c) === choiceKey(choice);
            const cents = priceOf(printer.prices, c.paperSize, c.colorMode);
            return (
              <button
                key={choiceKey(c)}
                type="button"
                aria-pressed={selected}
                onClick={() => setPicked(choiceKey(c))}
                className={cn(
                  'flex min-h-11 items-center justify-between gap-3 rounded-lg px-3 text-left transition-colors disabled:opacity-45',
                  selected ? 'bg-primary-soft text-primary-strong font-semibold' : 'hover:bg-accent',
                )}
              >
                <span className="flex items-center gap-2.5">
                  <span aria-hidden className={cn('size-4 rounded-full border-2', selected ? 'border-primary border-[5px]' : 'border-input')} />
                  {PAPER_SIZE_LABEL[c.paperSize]}, {COLOR_MODE_LABEL[c.colorMode].toLowerCase()}
                </span>
                <span className="tabular-nums">{cents === null ? '' : formatCents(cents)}</span>
              </button>
            );
          })}
        </fieldset>
        <div className="grid justify-items-center gap-3">
          <TestPrinter
            stage={stage}
            color={choice?.colorMode === 'COLOR'}
            tone={printerReadiness(printer).tone}
            label={outcome?.printed ? 'The test page is in the tray' : `${printer.name}`}
          />
          <ol aria-live="polite" className="grid w-full gap-1.5 text-sm">
            {TEST_PAGE_STEPS.map((label, i) => {
              const done = outcome?.printed || (step !== null && i < step);
              const now = step === i;
              return (
                <li key={label} className={cn('flex items-center gap-2.5', !done && !now && 'text-muted-foreground')}>
                  <span
                    aria-hidden
                    className={cn(
                      'size-2 shrink-0 rounded-full',
                      done ? 'bg-success' : now ? 'bg-primary animate-beat' : 'bg-background shadow-[inset_0_0_0_2px_var(--idle)]',
                    )}
                  />
                  {label}
                </li>
              );
            })}
          </ol>
          {outcome ? (
            <p role="status" className={cn('w-full text-sm font-semibold', outcome.printed ? 'text-success-foreground' : 'text-destructive')}>
              {outcome.text}
            </p>
          ) : null}
        </div>
      </div>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose} disabled={running}>
          Close
        </Button>
        <Button onClick={() => void start()} disabled={running || blocker !== null || !choice}>
          <PrinterIcon aria-hidden />
          {running ? 'Printing…' : outcome ? 'Print another' : 'Print test page'}
        </Button>
      </DialogFooter>
    </>
  );
}
