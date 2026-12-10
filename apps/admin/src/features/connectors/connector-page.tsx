'use client';

import type { AgentResponse } from '@selfprint/api-contract';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { BanIcon, EllipsisIcon, KeyRoundIcon } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { Breadcrumbs } from '@/components/app/breadcrumbs';
import { ConfirmDialog, ConsequenceList } from '@/components/app/confirm-dialog';
import { DetailItem, DetailList } from '@/components/app/detail-list';
import { ErrorAlert, ErrorLine } from '@/components/app/error-alert';
import { PageSkeleton } from '@/components/app/loading';
import { PageHeader } from '@/components/app/page-header';
import { Section } from '@/components/app/section';
import { StatusDot } from '@/components/app/status-dot';
import { ConnectorGlyph } from '@/components/art/glyphs';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useApi } from '@/lib/api/api-provider';
import { ERROR_TEXT, errorText } from '@/lib/api/error-messages';
import { queryKeys } from '@/lib/api/query-keys';
import { countOf, formatDate, formatDateTime, formatTime } from '@/lib/format';
import { connectorsPath, locationPath, printerPath } from '@/lib/routes';
import { useNow } from '@/lib/use-now';
import { printerReadiness } from '../printers/printer-rules';
import { usePrinters } from '../printers/use-printers';
import { useCanManage, useShop } from '../shops/shop-context';
import {
  connectorDetail,
  connectorState,
  newCodeWarning,
  PAIRING_CODE_MINUTES,
  pairingCodeError,
  revokeConsequences,
  revokeSummary,
} from './connector-rules';
import { DownloadMenu } from './download-menu';
import { NewCodeButton, NewCodeConfirm, usePairingCode, type PairingCode } from './pairing-code-dialog';
import { PrinterSearch } from './printer-search';
import { useAgents } from './use-agents';

/** One connector. The API has no GET for a single one: it comes from the list, which is small and polled anyway. */
export function ConnectorPage({ agentId }: { agentId: string }) {
  const { tenantId } = useShop();
  const agents = useAgents(tenantId);
  const header = (
    <PageHeader crumbs={<Breadcrumbs items={[{ href: connectorsPath(tenantId), label: 'Connectors' }]} current="Connector" />} title="Connector" />
  );

  if (agents.isPending) return <PageSkeleton />;
  if (agents.isError) {
    return (
      <>
        {header}
        <ErrorAlert error={agents.error} onRetry={() => void agents.refetch()} />
      </>
    );
  }
  const agent = agents.data.find((candidate) => candidate.id === agentId);
  if (!agent) {
    return (
      <>
        {header}
        <ErrorLine>{ERROR_TEXT.agentNotFound}</ErrorLine>
      </>
    );
  }
  return <ConnectorView agent={agent} />;
}

type ConnectorDialog = 'code' | 'revoke';

/**
 * One connector: its state at the top; while it pairs, the steps left on the shop's PC; once paired, its printers
 * and the search for more. A new code and revoking ask first (D-118).
 */
function ConnectorView({ agent }: { agent: AgentResponse }) {
  const { tenantId } = useShop();
  const canManage = useCanManage();
  const api = useApi();
  const queryClient = useQueryClient();
  const now = useNow(30_000);
  const code = usePairingCode();
  const [dialog, setDialog] = useState<ConnectorDialog | null>(null);
  const state = connectorState(agent, now);
  const warning = newCodeWarning(agent, now);
  const paired = agent.status === 'PAIRED';
  const openOnly = (which: ConnectorDialog) => (open: boolean) => setDialog((current) => (open ? which : current === which ? null : current));

  const revoke = useMutation({
    mutationFn: () => api('revokeAgent', { params: { tenantId, agentId: agent.id } }),
    onSuccess: async (result) => {
      toast.success(revokeSummary(result));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.agents(tenantId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.printers(tenantId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.attention(tenantId) }),
      ]);
    },
    onError: (error) => toast.error(errorText(error, pairingCodeError)),
  });

  return (
    <>
      <PageHeader
        crumbs={<Breadcrumbs items={[{ href: connectorsPath(tenantId), label: 'Connectors' }]} current={agent.name} />}
        media={<ConnectorGlyph tone={state.tone} size={64} />}
        title={agent.name}
        description={
          <span className="text-ink-soft flex flex-wrap items-center gap-x-3.5 gap-y-1">
            <strong className="text-foreground inline-flex items-center gap-2 font-semibold">
              <StatusDot tone={state.tone} live={state.live} />
              {state.label}
            </strong>
            <span>{connectorDetail(agent, now)}</span>
          </span>
        }
        actions={
          canManage && agent.status !== 'REVOKED' ? (
            // Not modal: its items open dialogs (printers-page.tsx).
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" aria-label={`More for ${agent.name}`}>
                  <EllipsisIcon aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-56">
                {paired ? (
                  <>
                    <DropdownMenuItem onSelect={() => setDialog('code')}>
                      <KeyRoundIcon aria-hidden />
                      New pairing code…
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                  </>
                ) : null}
                <DropdownMenuItem variant="destructive" onSelect={() => setDialog('revoke')}>
                  <BanIcon aria-hidden />
                  Revoke connector…
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : undefined
        }
      />

      <div className="flex flex-wrap items-start gap-x-14 gap-y-8">
        {state.kind === 'waiting' || state.kind === 'expired' ? <FinishPairing agent={agent} code={code} now={now} /> : null}
        {paired ? <ItsPrinters agent={agent} /> : null}
        <Section title="Details" className="flex-[1_1_380px]">
          <DetailList>
            <DetailItem term="Location">
              <Link href={locationPath(tenantId, agent.location.id)} className="text-primary font-semibold underline-offset-4 hover:underline">
                {agent.location.name}
              </Link>
            </DetailItem>
            <DetailItem term="Last seen">{agent.lastSeenAt ? formatDateTime(agent.lastSeenAt) : 'Never'}</DetailItem>
            <DetailItem term="Version">
              <span className="font-mono text-[13px]">{agent.agentVersion ?? '—'}</span>
            </DetailItem>
            {state.kind === 'waiting' && agent.pairingExpiresAt ? <DetailItem term="Code works until">{formatTime(agent.pairingExpiresAt)}</DetailItem> : null}
            {agent.revokedAt ? <DetailItem term="Revoked">{formatDateTime(agent.revokedAt)}</DetailItem> : null}
            <DetailItem term="Added">{formatDate(agent.createdAt)}</DetailItem>
          </DetailList>
        </Section>
      </div>

      {paired ? <PrinterSearch agent={agent} /> : null}

      {warning ? <NewCodeConfirm agent={agent} code={code} warning={warning} open={dialog === 'code'} onOpenChange={openOnly('code')} /> : null}
      <ConfirmDialog
        open={dialog === 'revoke'}
        onOpenChange={openOnly('revoke')}
        title={`Revoke ${agent.name}?`}
        description="It stops working for good. This can't be undone."
        confirmLabel="Revoke connector"
        destructive
        // A paired one leaves printers and orders behind: its name is typed to confirm.
        {...(paired ? { requireText: agent.name } : {})}
        onConfirm={() => revoke.mutateAsync()}
      >
        <ConsequenceList items={revokeConsequences(agent)} />
      </ConfirmDialog>
      {code.dialog}
    </>
  );
}

const FINISH_STEPS = (name: string) => [
  `Download the connector on ${name} and install it.`,
  'Paste the pairing code when the installer asks.',
  'It shows Online here a moment later.',
];

/** While it pairs: what is left on the shop's PC, and a new code when the last one was lost or ran out. */
function FinishPairing({ agent, code, now }: { agent: AgentResponse; code: PairingCode; now: number }) {
  return (
    <Section title="To finish pairing" actions={<DownloadMenu />} className="flex-[1_1_380px]">
      <ol className="border-border grid gap-3 border-t pt-4">
        {FINISH_STEPS(agent.name).map((text, i) => (
          <li key={text} className="flex items-start gap-3">
            <span className="bg-primary-soft text-primary-strong grid size-6 shrink-0 place-items-center rounded-full text-[13px] font-bold">{i + 1}</span>
            <span className="pt-0.5">{text}</span>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-3">
        <NewCodeButton agent={agent} code={code} now={now} label="Get a new pairing code" />
        <p className="text-muted-foreground text-[13px]">Each code works once, for {PAIRING_CODE_MINUTES} minutes.</p>
      </div>
    </Section>
  );
}

/** The printers that print through it, each with its state. The search below adds more. */
function ItsPrinters({ agent }: { agent: AgentResponse }) {
  const { tenantId } = useShop();
  const printers = usePrinters(tenantId);
  const byId = new Map((printers.data ?? []).map((printer) => [printer.id, printer]));
  return (
    <Section
      title="Its printers"
      description={agent.printers.length > 0 ? `${countOf(agent.printers.length, 'printer', 'printers')} at ${agent.location.name}` : undefined}
      className="flex-[1_1_380px]"
    >
      {agent.printers.length === 0 ? (
        <p className="text-muted-foreground border-border border-t pt-4 text-sm">None yet. Find the printers on its network below and add them.</p>
      ) : (
        <ul className="border-border border-t">
          {agent.printers.map((ref) => {
            const printer = byId.get(ref.id);
            const readiness = printer ? printerReadiness(printer) : null;
            return (
              <li key={ref.id} className="border-hairline flex min-h-12 items-center justify-between gap-3 border-b">
                <span className="flex min-w-0 items-center gap-2.5">
                  {readiness ? <StatusDot tone={readiness.tone} /> : null}
                  <Link href={printerPath(tenantId, ref.id)} className="hover:text-primary truncate font-semibold">
                    {ref.name}
                  </Link>
                </span>
                {readiness ? <span className="text-muted-foreground shrink-0 text-[13px]">{readiness.label}</span> : null}
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}
