'use client';

import type { AdminOrderResponse } from '@selfprint/api-contract';
import Link from 'next/link';
import { Breadcrumbs } from '@/components/app/breadcrumbs';
import { DetailItem, DetailList } from '@/components/app/detail-list';
import { ErrorAlert } from '@/components/app/error-alert';
import { PageSkeleton } from '@/components/app/loading';
import { PageHeader } from '@/components/app/page-header';
import { Section } from '@/components/app/section';
import { StatusDot } from '@/components/app/status-dot';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { isApiRequestError } from '@/lib/api/client';
import { formatCents, formatDateTime } from '@/lib/format';
import { JOB_STATE_LABEL, ORDER_STATUS_LABEL, PAYMENT_STATUS_LABEL } from '@/lib/labels';
import { printerPath, shopPath } from '@/lib/routes';
import { JOB_STATE_TONE, ORDER_STATUS_TONE, PAYMENT_STATUS_TONE } from '@/lib/status-tones';
import { useShop } from '../shops/shop-context';
import { useMe } from '../shops/use-me';
import { OrderDecision } from './order-decision';
import { actorLabel, availableResolutions, getOrderError, jobErrorCode, jobErrorText, moneyHeld, orderProblem } from './resolution';
import { useAdminOrder } from './use-order';

/** One order: what went wrong and the decision, then its money, its print attempts and its history (D-113). */
export function OrderPage({ orderId }: { orderId: string }) {
  const { tenantId } = useShop();
  const order = useAdminOrder(tenantId, orderId);
  const crumbs = <Breadcrumbs items={[{ href: shopPath(tenantId), label: 'Overview' }]} current={order.data ? `Order ${order.data.shortCode}` : 'Order'} />;

  if (order.isPending) return <PageSkeleton />;
  if (order.isError) {
    const missing = isApiRequestError(order.error) && order.error.status < 500 && order.error.status !== 0;
    return (
      <>
        <PageHeader crumbs={crumbs} title="Order" />
        <ErrorAlert error={order.error} describe={getOrderError} {...(missing ? {} : { onRetry: () => void order.refetch() })} />
      </>
    );
  }

  const data = order.data;
  return (
    <>
      <PageHeader
        crumbs={crumbs}
        title={
          <>
            Order <span className="font-mono tracking-[0.04em]">{data.shortCode}</span>
          </>
        }
        description={
          <span className="text-foreground inline-flex items-center gap-2 font-semibold">
            <StatusDot tone={ORDER_STATUS_TONE[data.status]} />
            {ORDER_STATUS_LABEL[data.status]}
            <span className="text-muted-foreground font-normal">· came in {formatDateTime(data.createdAt)}</span>
          </span>
        }
      />
      <Decision order={data} />
      <div className="grid gap-x-14 gap-y-10 lg:grid-cols-2">
        <Section title="Order">
          <DetailList>
            <DetailItem term="Total">{data.totalCents === null ? '—' : <span className="tabular-nums">{formatCents(data.totalCents)}</span>}</DetailItem>
            <DetailItem term="Printed sides">{data.impressions ?? '—'}</DetailItem>
            <DetailItem term="Printer">
              <Link href={printerPath(tenantId, data.printer.id)} className="text-primary font-semibold hover:underline">
                {data.printer.name}
              </Link>
            </DetailItem>
            <DetailItem term="Came in">{formatDateTime(data.createdAt)}</DetailItem>
          </DetailList>
        </Section>
        <Payment order={data} />
      </div>
      <Jobs order={data} />
      <History order={data} />
    </>
  );
}

/** What went wrong and the choice, only for orders that wait for one or just had it (D-113). */
function Decision({ order }: { order: AdminOrderResponse }) {
  if (order.status !== 'NEEDS_ATTENTION' && order.status !== 'PARTIAL') return null;
  const held = moneyHeld(order);
  const decides = availableResolutions(order).length > 0;
  return (
    <Section
      title="What should happen with this order?"
      description={
        held && order.payment ? `${formatCents(order.payment.amountCents)} is on hold on the customer's card until you decide.` : 'No money is on hold for this order.'
      }
    >
      <div className="border-border grid gap-3 border-t pt-4">
        <p>{orderProblem(order)}</p>
        {order.status === 'PARTIAL' && held ? (
          <p className="text-muted-foreground text-[13px]">Charge or release the whole amount: charging only part of it isn&apos;t possible yet.</p>
        ) : null}
        {decides ? (
          <OrderDecision order={order} />
        ) : (
          <p className="text-muted-foreground">{order.payment?.settling ? 'A charge or a release is on its way.' : "This order doesn't need a decision."}</p>
        )}
      </div>
    </Section>
  );
}

function Payment({ order }: { order: AdminOrderResponse }) {
  const payment = order.payment;
  return (
    <Section title="Payment">
      {payment ? (
        <DetailList>
          <DetailItem term="Status">
            <StatusDot tone={PAYMENT_STATUS_TONE[payment.status]} />
            {PAYMENT_STATUS_LABEL[payment.status]}
            {payment.settling ? <span className="text-muted-foreground">· a charge or a release is on its way</span> : null}
          </DetailItem>
          <DetailItem term="Amount">
            <span className="tabular-nums">{formatCents(payment.amountCents)}</span>
          </DetailItem>
          <DetailItem term="On hold since">{payment.authorizedAt ? formatDateTime(payment.authorizedAt) : '—'}</DetailItem>
        </DetailList>
      ) : (
        <p className="border-border text-muted-foreground border-t py-3">The customer hasn&apos;t paid for this order.</p>
      )}
    </Section>
  );
}

function Jobs({ order }: { order: AdminOrderResponse }) {
  return (
    <Section title="Print attempts" description="Each time the order was sent to the printer.">
      {order.jobs.length === 0 ? (
        <p className="border-border text-muted-foreground border-t py-3">It hasn&apos;t been sent to the printer yet.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Attempt</TableHead>
              <TableHead>State</TableHead>
              <TableHead className="text-right">Printed sides</TableHead>
              <TableHead>What the printer said</TableHead>
              <TableHead className="text-right">Sent</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {order.jobs.map((job) => (
              <TableRow key={job.attempt}>
                <TableCell className="tabular-nums">#{job.attempt}</TableCell>
                <TableCell>
                  <span className="inline-flex items-center gap-2">
                    <StatusDot tone={JOB_STATE_TONE[job.state]} />
                    {JOB_STATE_LABEL[job.state]}
                  </span>
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {job.impressionsCompleted ?? '?'} of {job.expectedImpressions}
                </TableCell>
                <TableCell className="whitespace-normal">
                  <JobError code={job.errorCode} />
                </TableCell>
                <TableCell className="text-muted-foreground text-right">{formatDateTime(job.dispatchedAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Section>
  );
}

function History({ order }: { order: AdminOrderResponse }) {
  const me = useMe();
  const myId = me.data?.user.id ?? '';
  return (
    <Section title="History" description="Every change to this order and who made it.">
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
    </Section>
  );
}

/**
 * What the printer said on one attempt: in words (D-155), with its code under them for whoever services the printer,
 * when the words don't already name it and it looks like a code (D-156).
 */
function JobError({ code }: { readonly code: string | null }) {
  if (!code) return <span className="text-muted-foreground">—</span>;
  const shownCode = jobErrorCode(code);
  return (
    <span className="grid gap-0.5">
      <span>{jobErrorText(code)}</span>
      {shownCode ? <span className="text-muted-foreground font-mono text-xs">{shownCode}</span> : null}
    </span>
  );
}
