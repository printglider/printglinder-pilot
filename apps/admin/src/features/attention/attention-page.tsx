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
import { useShop } from '../shops/shop-context';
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
    help: 'They failed after every retry. Contact Self Print support.',
  },
  documentsStuck: {
    title: 'Files stuck in review',
    help: "Uploaded files that were never checked. The customer can't pay for them.",
  },
  jobsUnacknowledged: {
    title: 'Jobs the connector never confirmed',
    help: "Check that the shop's PC is on and connected.",
  },
};

/** The shop's home: what needs a person, by section, oldest first (D-114, D-140). */
export function AttentionPage() {
  const { tenantId } = useShop();
  const attention = useAttention(tenantId);

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Needs attention"
        description="Orders a person must look at. This page refreshes by itself every 30 seconds."
      />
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
          Nothing needs a person right now.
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
                  <TableHead>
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
