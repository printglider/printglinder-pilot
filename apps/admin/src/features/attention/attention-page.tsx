'use client';

import type { AdminOrderResponse, AttentionResponse } from '@selfprint/api-contract';
import type { UseQueryResult } from '@tanstack/react-query';
import { CircleCheckIcon } from 'lucide-react';
import Link from 'next/link';
import { ErrorAlert } from '@/components/app/error-alert';
import { PageSkeleton } from '@/components/app/loading';
import { PageHeader } from '@/components/app/page-header';
import { OrderStatusBadge } from '@/components/app/status-badges';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatCents, formatDateTime } from '@/lib/format';
import { orderPath } from '@/lib/routes';
import { useAdminOrders } from '../orders/use-order';
import { useAgents } from '../connectors/use-agents';
import { usePrinters } from '../printers/use-printers';
import { useShop } from '../shops/shop-context';
import { connectorsPath, printersPath } from '@/lib/routes';
import { ATTENTION_SECTIONS, attentionOrderIds, attentionTotal, useAttention } from './use-attention';

const SECTION_TEXT: Record<(typeof ATTENTION_SECTIONS)[number], { title: string; help: string }> = {
  awaitingDecision: {
    title: 'Waiting for your decision',
    help: "The printer couldn't confirm these orders. The money is on hold on the customer's card until you decide.",
  },
  authorizationsExpiring: {
    title: 'Card holds about to expire',
    help: 'On hold for 5 days or more. Decide now, or the money is lost.',
  },
  settlementsFailed: {
    title: 'Charges or releases that failed',
    help: 'They failed after every retry. Contact PrintGlider support.',
  },
  documentsStuck: {
    title: 'Files stuck in review',
    help: "Uploaded files that were never checked. The customer can't pay for them.",
  },
  jobsUnacknowledged: {
    title: 'Orders the printer never confirmed',
    help: "The connector didn't confirm these. Check that the shop's PC is on and connected.",
  },
};

/** The shop's home: what needs a person, by section, oldest first (D-114, D-140). */
export function AttentionPage() {
  const { tenantId } = useShop();
  const attention = useAttention(tenantId);

  return (
    <div className="grid gap-6">
      <PageHeader title="Dashboard" description="How your shop is doing right now. This page updates by itself every 30 seconds." />
      <ShopSummary tenantId={tenantId} pending={attention.data ? attentionTotal(attention.data) : null} />
      <h2 className="text-lg font-semibold tracking-tight">Needs attention</h2>
      {attention.isError && !attention.data ? <ErrorAlert error={attention.error} onRetry={() => void attention.refetch()} /> : null}
      {attention.isPending ? <PageSkeleton rows={2} /> : null}
      {attention.data ? <AttentionSections report={attention.data} tenantId={tenantId} /> : null}
    </div>
  );
}

function AttentionSections({ report, tenantId }: { report: AttentionResponse; tenantId: string }) {
  const ids = attentionOrderIds(report);
  const orders = useAdminOrders(tenantId, ids);
  const byId = new Map(ids.map((id, i) => [id, orders[i]]));

  if (attentionTotal(report) === 0) {
    return (
      <Card>
        <CardContent className="flex items-center gap-3 text-sm">
          <CircleCheckIcon className="text-success size-5" aria-hidden />
          All good. Nothing needs you right now.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="grid gap-4">
      {ATTENTION_SECTIONS.filter((section) => report[section].count > 0).map((section) => (
        <Card key={section}>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              {SECTION_TEXT[section].title}
              <span className="text-muted-foreground font-normal">({report[section].count})</span>
            </CardTitle>
            <CardDescription>{SECTION_TEXT[section].help}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Order</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Printer</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead className="text-right">
                    <span className="sr-only">Open</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {report[section].orderIds.map((orderId) => (
                  <OrderRow key={orderId} tenantId={tenantId} orderId={orderId} query={byId.get(orderId)} />
                ))}
              </TableBody>
            </Table>
            {report[section].count > report[section].orderIds.length ? (
              <p className="text-muted-foreground text-xs">
                Showing the oldest {report[section].orderIds.length} of {report[section].count}.
              </p>
            ) : null}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function OrderRow({ tenantId, orderId, query }: { tenantId: string; orderId: string; query: UseQueryResult<AdminOrderResponse> | undefined }) {
  const order = query?.data;
  const open = (
    <Button asChild variant="outline" size="sm">
      <Link href={orderPath(tenantId, orderId)}>Open</Link>
    </Button>
  );
  if (!order) {
    return (
      <TableRow>
        <TableCell colSpan={5}>
          {query?.isError ? <span className="text-muted-foreground text-sm">Couldn&apos;t load this order.</span> : <Skeleton className="h-5 w-full" />}
        </TableCell>
        <TableCell className="text-right">{open}</TableCell>
      </TableRow>
    );
  }
  return (
    <TableRow>
      <TableCell className="font-mono font-medium">{order.shortCode}</TableCell>
      <TableCell>
        <OrderStatusBadge status={order.status} />
      </TableCell>
      <TableCell>{order.printer.name}</TableCell>
      <TableCell className="text-right tabular-nums">{order.totalCents === null ? '—' : formatCents(order.totalCents)}</TableCell>
      <TableCell className="text-muted-foreground">{formatDateTime(order.createdAt)}</TableCell>
      <TableCell className="text-right">{open}</TableCell>
    </TableRow>
  );
}

/** Pilot: the three numbers a shop owner checks first, each linking to where it is fixed. */
function ShopSummary({ tenantId, pending }: { tenantId: string; pending: number | null }) {
  const printers = usePrinters(tenantId);
  const agents = useAgents(tenantId);
  const taking = printers.data?.filter((p) => p.linked && p.enabled && p.status !== 'OFFLINE' && p.status !== 'ERROR').length;
  const paired = agents.data?.filter((a) => a.status === 'PAIRED') ?? [];
  const online = paired.filter((a) => a.online).length;
  const tiles = [
    {
      label: 'Printers taking orders',
      value: printers.data ? `${taking} of ${printers.data.length}` : '…',
      good: printers.data ? taking === printers.data.length && printers.data.length > 0 : null,
      href: printersPath(tenantId),
    },
    {
      label: 'Connectors online',
      value: agents.data ? `${online} of ${paired.length}` : '…',
      good: agents.data ? paired.length > 0 && online === paired.length : null,
      href: connectorsPath(tenantId),
    },
    { label: 'Orders needing you', value: pending === null ? '…' : String(pending), good: pending === null ? null : pending === 0, href: null },
  ];
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      {tiles.map((t) => {
        const body = (
          <Card className="h-full">
            <CardContent className="grid gap-1">
              <span className="text-muted-foreground text-sm font-medium">{t.label}</span>
              <span className="flex items-center gap-2 text-3xl font-semibold tabular-nums">
                {t.value}
                {t.good === null ? null : (
                  <span className={t.good ? 'bg-success size-2.5 rounded-full' : 'bg-warning size-2.5 rounded-full'} aria-hidden />
                )}
              </span>
            </CardContent>
          </Card>
        );
        return t.href ? (
          <Link key={t.label} href={t.href} className="focus-visible:ring-ring rounded-xl transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:outline-none">
            {body}
          </Link>
        ) : (
          <div key={t.label}>{body}</div>
        );
      })}
    </div>
  );
}
