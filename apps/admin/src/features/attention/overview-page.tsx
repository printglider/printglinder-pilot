'use client';

import type { AdminOrderResponse, AttentionResponse, PrinterResponse } from '@selfprint/api-contract';
import type { UseQueryResult } from '@tanstack/react-query';
import { PrinterIcon, ReceiptTextIcon } from 'lucide-react';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { ErrorAlert } from '@/components/app/error-alert';
import { Gauge } from '@/components/app/gauge';
import { OrderCode } from '@/components/app/order-code';
import { PageHeader } from '@/components/app/page-header';
import { Section } from '@/components/app/section';
import { StatusDot } from '@/components/app/status-dot';
import { StatusIcon } from '@/components/app/status-icon';
import { PrinterGlyph, printerShape } from '@/components/art/glyphs';
import { EmptyCheck } from '@/components/art/scenes';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { formatCents, formatLongDate, formatUpdated, formatWhen } from '@/lib/format';
import { ORDER_STATUS_LABEL } from '@/lib/labels';
import { historyPath, orderPath, printerPath, printersPath } from '@/lib/routes';
import { useNow } from '@/lib/use-now';
import { cn } from '@/lib/utils';
import { connectorCounts, connectorsNote } from '../connectors/connector-rules';
import { useAgents } from '../connectors/use-agents';
import { OrderDecision } from '../orders/order-decision';
import { moneyHeld, orderProblem } from '../orders/resolution';
import { useAdminOrders } from '../orders/use-order';
import { PricesDialog } from '../printers/prices-dialog';
import { notReadyNote, printerReadiness, printersByAttention, readyForCustomers } from '../printers/printer-rules';
import { usePrinters } from '../printers/use-printers';
import { useCanManage, useShop } from '../shops/shop-context';
import { ATTENTION_SECTIONS, attentionOrderIds, attentionTotal, needsYouNote, useAttention } from './use-attention';

/** How many printers the overview lists; the rest are one click away. */
const PRINTERS_SHOWN = 6;

/** The sections besides the decisions: what else needs a person, and what to do about it (D-114). */
const OTHER_SECTIONS = ATTENTION_SECTIONS.filter((section) => section !== 'awaitingDecision');

const SECTION_TEXT: Record<(typeof OTHER_SECTIONS)[number], { title: string; help: string; tone: 'warn' | 'bad' }> = {
  authorizationsExpiring: {
    title: 'Card holds about to expire',
    help: 'On hold for 5 days or more. Decide now, or the money is lost.',
    tone: 'bad',
  },
  settlementsFailed: {
    title: 'Charges or releases that failed',
    help: 'They failed after every retry. Contact PrintGlider support.',
    tone: 'bad',
  },
  documentsStuck: {
    title: 'Files stuck in review',
    help: "Uploaded files that were never checked. The customer can't pay for them.",
    tone: 'warn',
  },
  jobsUnacknowledged: {
    title: 'Orders the printer never confirmed',
    help: "The connector didn't confirm these. Check that the shop's PC is on and connected.",
    tone: 'warn',
  },
};

type OrderQueries = ReadonlyMap<string, UseQueryResult<AdminOrderResponse>>;

/**
 * The shop's home (D-114, D-140): today at a glance, the orders whose money waits for a decision, and how each
 * printer is doing. It refreshes on its own every 30 seconds.
 */
export function OverviewPage() {
  const { tenantId } = useShop();
  const attention = useAttention(tenantId);
  const now = useNow(15_000);
  const updated = formatUpdated(attention.dataUpdatedAt, now);

  return (
    <>
      <PageHeader
        title="Overview"
        description={`${formatLongDate(new Date(now))}.${updated ? ` ${updated}.` : ''}`}
        actions={
          <>
            <Button asChild variant="outline">
              <Link href={historyPath(tenantId)}>
                <ReceiptTextIcon aria-hidden />
                Order history
              </Link>
            </Button>
            <Button asChild>
              <Link href={printersPath(tenantId)}>
                <PrinterIcon aria-hidden />
                Manage printers
              </Link>
            </Button>
          </>
        }
      />
      <Glance report={attention.data} now={now} />
      <div className="flex flex-wrap items-start gap-x-14 gap-y-10">
        <div className="flex min-w-0 flex-[1.7_1_440px] flex-col gap-10">
          <Section title="Waiting for your decision" description="The money stays on hold until you decide.">
            {attention.isError && !attention.data ? <ErrorAlert error={attention.error} onRetry={() => void attention.refetch()} /> : null}
            {attention.isPending ? <Skeleton className="h-28 w-full" /> : null}
            {attention.data ? <AttentionLists report={attention.data} now={now} /> : null}
          </Section>
        </div>
        <PrintersNow />
      </div>
    </>
  );
}

/** Three numbers between hairlines: what needs you, printers ready, connectors online. */
function Glance({ report, now }: { report: AttentionResponse | undefined; now: number }) {
  const { tenantId } = useShop();
  const printers = usePrinters(tenantId);
  const agents = useAgents(tenantId);
  const needs = report ? attentionTotal(report) : null;
  const ready = printers.data?.filter((printer) => readyForCustomers(printer)).length ?? 0;
  const counts = agents.data ? connectorCounts(agents.data, now) : null;

  return (
    <section aria-label="Today at a glance" className="border-border divide-border grid border-y max-sm:divide-y sm:grid-cols-3 sm:divide-x">
      <Stat label="Needs you" note={report ? needsYouNote(report) : null}>
        {needs === null ? null : <span className={cn(needs > 0 && 'text-warning-foreground')}>{needs}</span>}
      </Stat>
      <Stat label="Printers ready" note={printers.data ? notReadyNote(printers.data) : null} gauge={printers.data ? [ready, printers.data.length] : null}>
        {printers.data ? <OfTotal value={ready} total={printers.data.length} /> : null}
      </Stat>
      <Stat label="Connectors online" note={agents.data ? connectorsNote(agents.data, now) : null} gauge={counts ? [counts.online, counts.active] : null}>
        {counts ? <OfTotal value={counts.online} total={counts.active} /> : null}
      </Stat>
    </section>
  );
}

function Stat({ label, note, gauge, children }: { label: string; note: string | null; gauge?: readonly [number, number] | null; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 py-5 sm:px-6 sm:first:pl-0">
      <span className="text-muted-foreground text-[13px] font-semibold">{label}</span>
      <span className="title text-[40px] tabular-nums">{children ?? <Skeleton className="h-10 w-20" />}</span>
      {gauge ? <Gauge value={gauge[0]} total={gauge[1]} /> : null}
      <span className="text-muted-foreground text-[13px]">{note ?? ' '}</span>
    </div>
  );
}

function OfTotal({ value, total }: { value: number; total: number }) {
  return (
    <>
      {value} <span className="text-muted-foreground text-lg font-medium tracking-normal">of {total}</span>
    </>
  );
}

/** The decisions, then whatever else needs a look. Every order of the report is loaded once (D-140). */
function AttentionLists({ report, now }: { report: AttentionResponse; now: number }) {
  const { tenantId } = useShop();
  const ids = attentionOrderIds(report);
  const queries = useAdminOrders(tenantId, ids);
  const byId: OrderQueries = new Map(ids.map((id, i) => [id, queries[i] as UseQueryResult<AdminOrderResponse>]));
  const expiring = new Set(report.authorizationsExpiring.orderIds);
  const decisions = report.awaitingDecision;
  const others = OTHER_SECTIONS.filter((section) => report[section].count > 0);

  return (
    <>
      {decisions.count === 0 ? (
        <div className="border-border flex items-center gap-5 border-t py-7">
          <EmptyCheck />
          <div className="grid gap-1">
            <p className="font-semibold">Nothing needs you</p>
            <p className="text-muted-foreground">When a print fails or stops halfway, it shows up here so you decide what happens with the money.</p>
          </div>
        </div>
      ) : (
        <ul>
          {decisions.orderIds.map((orderId) => (
            <DecisionItem key={orderId} orderId={orderId} query={byId.get(orderId)} expiring={expiring.has(orderId)} now={now} />
          ))}
        </ul>
      )}
      {decisions.count > decisions.orderIds.length ? (
        <p className="text-muted-foreground pt-2 text-[13px]">
          The oldest {decisions.orderIds.length} of {decisions.count}. The rest show up as you decide these.
        </p>
      ) : null}
      {others.length > 0 ? (
        <div className="mt-8 grid gap-2">
          <h3 className="text-base font-semibold">Also needs a look</h3>
          <ul>
            {others.map((section) => (
              <li key={section} className="border-hairline first:border-border grid gap-2 border-t py-4">
                <p className="flex items-center gap-2 font-semibold">
                  <StatusDot tone={SECTION_TEXT[section].tone} />
                  {SECTION_TEXT[section].title}
                  <span className="text-muted-foreground font-normal tabular-nums">{report[section].count}</span>
                </p>
                <p className="text-muted-foreground text-[13px]">{SECTION_TEXT[section].help}</p>
                <div className="flex flex-wrap gap-2">
                  {report[section].orderIds.map((orderId) => {
                    const order = byId.get(orderId)?.data;
                    return order ? (
                      <OrderCode key={orderId} code={order.shortCode} href={orderPath(tenantId, orderId)} />
                    ) : (
                      <Skeleton key={orderId} className="h-[30px] w-20" />
                    );
                  })}
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  );
}

function DecisionItem({
  orderId,
  query,
  expiring,
  now,
}: {
  orderId: string;
  query: UseQueryResult<AdminOrderResponse> | undefined;
  expiring: boolean;
  now: number;
}) {
  const { tenantId } = useShop();
  const order = query?.data;
  const row = 'border-hairline first:border-border flex flex-col gap-1.5 border-t py-4';
  if (!order) {
    return (
      <li className={row}>
        {query?.isError ? (
          <p className="text-muted-foreground text-sm">
            Couldn&apos;t load this order.{' '}
            <Link className="text-primary font-semibold hover:underline" href={orderPath(tenantId, orderId)}>
              Open it
            </Link>
          </p>
        ) : (
          <Skeleton className="h-20 w-full" />
        )}
      </li>
    );
  }
  return (
    <li className={row}>
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
        <OrderCode code={order.shortCode} href={orderPath(tenantId, order.id)} />
        <span className="inline-flex items-center gap-2 font-semibold">
          <StatusDot tone="warn" />
          {ORDER_STATUS_LABEL[order.status]}
        </span>
        <span className="text-muted-foreground text-[13px]">{formatWhen(order.createdAt, now)}</span>
        {order.payment ? (
          <span className="ml-auto flex items-baseline gap-1.5">
            <span className="text-lg font-semibold tabular-nums">{formatCents(order.payment.amountCents)}</span>
            <span className="text-muted-foreground text-[13px]">{moneyHeld(order) ? 'on hold' : 'not on hold'}</span>
          </span>
        ) : null}
      </div>
      <p>{orderProblem(order)}</p>
      {expiring ? <p className="text-destructive text-[13px] font-semibold">The hold on the card ends soon. Decide today, or the money is lost.</p> : null}
      <OrderDecision order={order} className="mt-1.5" />
    </li>
  );
}

/** Each printer in one line, what needs a look first: its drawing with its light, its name and its state. */
function PrintersNow() {
  const { tenantId } = useShop();
  const printers = usePrinters(tenantId);
  const canManage = useCanManage();
  const [pricing, setPricing] = useState<PrinterResponse | null>(null);
  const sorted = printers.data ? printersByAttention(printers.data) : [];
  const shown = sorted.slice(0, PRINTERS_SHOWN);

  return (
    <Section
      className="flex-[1_1_300px]"
      title="Printers right now"
      actions={
        <Link href={printersPath(tenantId)} className="text-primary inline-flex min-h-11 items-center text-[13px] font-semibold hover:underline">
          All printers
        </Link>
      }
    >
      {printers.isError && !printers.data ? <ErrorAlert error={printers.error} onRetry={() => void printers.refetch()} /> : null}
      {printers.isPending ? <Skeleton className="h-40 w-full" /> : null}
      {printers.data?.length === 0 ? (
        <p className="border-border text-muted-foreground border-t py-5">
          No printers yet.{' '}
          <Link href={printersPath(tenantId)} className="text-primary font-semibold hover:underline">
            Add your first one
          </Link>
        </p>
      ) : null}
      {shown.length > 0 ? (
        <ul>
          {shown.map((printer) => {
            const readiness = printerReadiness(printer);
            return (
              <li key={printer.id} className="border-hairline first:border-border flex min-h-16 items-center gap-3.5 border-t py-2">
                <PrinterGlyph tone={readiness.tone} shape={printerShape(printer.vendor)} live={readiness.group === 'ready'} />
                <div className="grid min-w-0 flex-1">
                  <Link href={printerPath(tenantId, printer.id)} className="hover:text-primary truncate font-semibold hover:underline">
                    {printer.name}
                  </Link>
                  <span className="text-ink-soft flex flex-wrap items-center gap-x-2 text-[13px]">
                    <StatusIcon glyph={readiness.glyph} tone={readiness.tone} />
                    {readiness.label}
                    {readiness.detailIsWarning ? <span className="text-warning-foreground">{readiness.detail}</span> : null}
                  </span>
                </div>
                {readiness.fix === 'prices' && canManage ? (
                  <Button variant="outline" size="sm" onClick={() => setPricing(printer)}>
                    Add prices
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {sorted.length > shown.length ? (
        <p className="text-muted-foreground pt-2 text-[13px]">
          And {sorted.length - shown.length} more in{' '}
          <Link href={printersPath(tenantId)} className="text-primary font-semibold hover:underline">
            Printers
          </Link>
          .
        </p>
      ) : null}
      {pricing ? <PricesDialog printer={pricing} open onOpenChange={(open) => !open && setPricing(null)} /> : null}
    </Section>
  );
}
