'use client';

import type { AdminOrderResponse, ResolutionAction } from '@selfprint/api-contract';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftIcon } from 'lucide-react';
import Link from 'next/link';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { ErrorAlert } from '@/components/app/error-alert';
import { PageSkeleton } from '@/components/app/loading';
import { PageHeader } from '@/components/app/page-header';
import { OrderStatusBadge, PaymentStatusBadge } from '@/components/app/status-badges';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useApi } from '@/lib/api/api-provider';
import { isApiRequestError } from '@/lib/api/client';
import { errorText } from '@/lib/api/error-messages';
import { queryKeys } from '@/lib/api/query-keys';
import { formatCents, formatDateTime } from '@/lib/format';
import { JOB_STATE_LABEL, ORDER_STATUS_LABEL } from '@/lib/labels';
import { shopPath } from '@/lib/routes';
import { useShop } from '../shops/shop-context';
import { useMe } from '../shops/use-me';
import { actorLabel, availableResolutions, getOrderError, moneyHeld, resolveOrderError, staleOrderAfter } from './resolution';
import { useAdminOrder } from './use-order';

export function OrderPage({ orderId }: { orderId: string }) {
  const { tenantId } = useShop();
  const order = useAdminOrder(tenantId, orderId);

  const back = (
    <Button asChild variant="ghost" size="sm" className="w-fit">
      <Link href={shopPath(tenantId)}>
        <ArrowLeftIcon />
        Needs attention
      </Link>
    </Button>
  );

  if (order.isPending) return <PageSkeleton />;
  if (order.isError) {
    const missing = isApiRequestError(order.error) && order.error.status < 500 && order.error.status !== 0;
    return (
      <div className="grid gap-6">
        <PageHeader title="Order" back={back} />
        <ErrorAlert error={order.error} describe={getOrderError} {...(missing ? {} : { onRetry: () => void order.refetch() })} />
      </div>
    );
  }

  const data = order.data;
  return (
    <div className="grid gap-6">
      <PageHeader
        back={back}
        title={
          <span className="flex flex-wrap items-center gap-3">
            Order <span className="font-mono">{data.shortCode}</span>
            <OrderStatusBadge status={data.status} />
          </span>
        }
      />
      <Decision order={data} />
      <div className="grid items-stretch gap-6 md:grid-cols-2">
        <Summary order={data} />
        <Payment order={data} />
      </div>
      <Jobs order={data} />
      <History order={data} />
    </div>
  );
}

function Summary({ order }: { order: AdminOrderResponse }) {
  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle>Summary</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
          <dt className="text-muted-foreground">Total</dt>
          <dd className="tabular-nums">{order.totalCents === null ? '—' : formatCents(order.totalCents)}</dd>
          <dt className="text-muted-foreground">Printed sides</dt>
          <dd className="tabular-nums">{order.impressions ?? '—'}</dd>
          <dt className="text-muted-foreground">Printer</dt>
          <dd>{order.printer.name}</dd>
          <dt className="text-muted-foreground">Created</dt>
          <dd>{formatDateTime(order.createdAt)}</dd>
        </dl>
      </CardContent>
    </Card>
  );
}

function Payment({ order }: { order: AdminOrderResponse }) {
  const payment = order.payment;
  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle>Payment</CardTitle>
      </CardHeader>
      <CardContent>
        {payment ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
            <dt className="text-muted-foreground">Status</dt>
            <dd>
              <PaymentStatusBadge status={payment.status} />
            </dd>
            <dt className="text-muted-foreground">Amount</dt>
            <dd className="tabular-nums">{formatCents(payment.amountCents)}</dd>
            <dt className="text-muted-foreground">On hold since</dt>
            <dd>{payment.authorizedAt ? formatDateTime(payment.authorizedAt) : '—'}</dd>
            {payment.settling ? (
              <dd className="text-muted-foreground col-span-2">A charge or a release is on its way.</dd>
            ) : null}
          </dl>
        ) : (
          <p className="text-muted-foreground text-sm">The customer hasn&apos;t paid for this order.</p>
        )}
      </CardContent>
    </Card>
  );
}

const ACTION_TEXT: Record<
  ResolutionAction,
  { label: string; labelNotHeld?: string; title: (amount: string) => string; titleNotHeld?: string; body: string }
> = {
  CAPTURE: {
    label: 'Charge the customer',
    labelNotHeld: 'Mark as printed',
    title: (amount) => `Charge ${amount}?`,
    titleNotHeld: 'Mark this order as printed?',
    body: 'The customer pays the whole order. Choose this when it printed correctly and was delivered.',
  },
  VOID: {
    label: 'Release the hold',
    labelNotHeld: 'Cancel the order',
    title: (amount) => `Release ${amount}?`,
    titleNotHeld: 'Cancel this order?',
    body: "The customer pays nothing. Choose this when the order didn't print or can't be delivered.",
  },
  REPRINT: {
    label: 'Print again',
    title: () => 'Print this order again?',
    body: 'The job goes to the printer again, at the same price. Check the printer first: nothing is reprinted on its own.',
  },
};

/** Charge, release or reprint, each after a confirmation (D-113). Any member may decide, OWNER or STAFF (D-115). */
function Decision({ order }: { order: AdminOrderResponse }) {
  const { tenantId } = useShop();
  const api = useApi();
  const queryClient = useQueryClient();
  const actions = availableResolutions(order);
  const held = moneyHeld(order);
  const amount = order.payment ? formatCents(order.payment.amountCents) : '';

  const resolve = useMutation({
    mutationFn: (action: ResolutionAction) =>
      api('resolveOrder', { params: { tenantId, orderId: order.id }, body: { action } }),
    onSuccess: async (result) => {
      toast.success(`Done. The order is now “${ORDER_STATUS_LABEL[result.status]}”.`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.order(tenantId, order.id) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.attention(tenantId) }),
      ]);
    },
    onError: async (error) => {
      toast.error(errorText(error, resolveOrderError));
      if (isApiRequestError(error) && staleOrderAfter(error.code)) {
        await queryClient.invalidateQueries({ queryKey: queryKeys.order(tenantId, order.id) });
      }
    },
  });

  if (actions.length === 0) {
    if (order.status !== 'NEEDS_ATTENTION' && order.status !== 'PARTIAL') return null;
    return (
      <Alert>
        <AlertDescription>
          {order.payment?.settling ? 'A charge or a release is on its way.' : "This order doesn't need a decision."}
        </AlertDescription>
      </Alert>
    );
  }

  return (
    <Card className="border-destructive/40">
      <CardHeader>
        <CardTitle>What should happen with this order?</CardTitle>
        <CardDescription>
          {held ? `${amount} is on hold on the customer's card until you decide.` : 'No money is on hold for this order.'}
          {order.status === 'PARTIAL'
            ? " Part of this order printed. Charge or release the whole amount: charging only part isn't possible yet."
            : null}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap justify-end gap-2">
        {[...actions].sort((a, b) => Number(a === 'CAPTURE') - Number(b === 'CAPTURE')).map((action) => {
          const text = ACTION_TEXT[action];
          const label = held ? text.label : (text.labelNotHeld ?? text.label);
          return (
            <ConfirmDialog
              key={action}
              trigger={
                <Button variant={action === 'CAPTURE' ? 'default' : 'outline'} disabled={resolve.isPending}>
                  {label}
                </Button>
              }
              title={held ? text.title(amount) : (text.titleNotHeld ?? text.title(amount))}
              description={text.body}
              confirmLabel={label}
              destructive={action === 'VOID'}
              onConfirm={() => resolve.mutateAsync(action)}
            />
          );
        })}
      </CardContent>
    </Card>
  );
}

function Jobs({ order }: { order: AdminOrderResponse }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Print attempts</CardTitle>
        <CardDescription>Each time the order was sent to the printer.</CardDescription>
      </CardHeader>
      <CardContent>
        {order.jobs.length === 0 ? (
          <p className="text-muted-foreground text-sm">It hasn&apos;t been sent to the printer yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Attempt</TableHead>
                <TableHead>State</TableHead>
                <TableHead className="text-right">Printed sides</TableHead>
                <TableHead>Problem</TableHead>
                <TableHead className="text-right">Sent</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {order.jobs.map((job) => (
                <TableRow key={job.attempt}>
                  <TableCell>#{job.attempt}</TableCell>
                  <TableCell>
                    <Badge variant={job.state === 'DONE' ? 'success' : job.state === 'FAILED' || job.state === 'UNKNOWN' ? 'destructive' : 'outline'}>
                      {JOB_STATE_LABEL[job.state]}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {job.impressionsCompleted ?? '?'} of {job.expectedImpressions}
                  </TableCell>
                  <TableCell className="text-muted-foreground font-mono text-xs">{job.errorCode ?? '—'}</TableCell>
                  <TableCell className="text-muted-foreground text-right">{formatDateTime(job.dispatchedAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function History({ order }: { order: AdminOrderResponse }) {
  const me = useMe();
  const myId = me.data?.user.id ?? '';
  return (
    <Card>
      <CardHeader>
        <CardTitle>History</CardTitle>
        <CardDescription>Every change to this order and who made it.</CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>When</TableHead>
              <TableHead>Change</TableHead>
              <TableHead>By</TableHead>
              <TableHead>Details</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {order.history.map((event, i) => (
              <TableRow key={`${event.at}-${i}`}>
                <TableCell className="text-muted-foreground">{formatDateTime(event.at)}</TableCell>
                <TableCell>
                  {event.from ? `${ORDER_STATUS_LABEL[event.from]} → ` : ''}
                  {ORDER_STATUS_LABEL[event.to]}
                </TableCell>
                <TableCell>{actorLabel(event.actor, myId)}</TableCell>
                <TableCell className="text-muted-foreground font-mono text-xs">{event.reason ?? '—'}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
