'use client';

import type { AgentResponse } from '@selfprint/api-contract';
import { BanIcon, CircleHelpIcon, LoaderCircleIcon, PlusIcon, SearchIcon } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ErrorAlert } from '@/components/app/error-alert';
import { PageSkeleton } from '@/components/app/loading';
import { OwnerOnly } from '@/components/app/owner-only';
import { PageHeader } from '@/components/app/page-header';
import { Section } from '@/components/app/section';
import { StatusText } from '@/components/app/status-icon';
import { ConnectorGlyph } from '@/components/art/glyphs';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { connectorPath } from '@/lib/routes';
import { useNow } from '@/lib/use-now';
import { useCanManage, useShop } from '../shops/shop-context';
import { AddConnectorDialog } from './add-connector-dialog';
import { canSearch, connectorDetail, connectorState, connectorsForList, type ConnectorState } from './connector-rules';
import { DownloadMenu } from './download-menu';
import { NewCodeButton, usePairingCode, type PairingCode } from './pairing-code-dialog';
import { RevokeConnectorDialog } from './revoke-connector-dialog';
import { SetupGuide } from './setup-guide';
import { useAgents } from './use-agents';
import { useStartDiscovery } from './use-discovery';

/**
 * Connectors: the program on a shop PC that sends orders to the printers (D-118). One flat table with each one's
 * state and its next step; while a location is being set up, the five steps show under it, else in "How it works".
 */
export function ConnectorsPage() {
  const { tenantId } = useShop();
  const agents = useAgents(tenantId);
  const now = useNow(30_000);
  const code = usePairingCode();
  const canManage = useCanManage();
  const [adding, setAdding] = useState(false);
  const [how, setHow] = useState(false);
  const [revoking, setRevoking] = useState<AgentResponse | null>(null);

  const list = connectorsForList(agents.data ?? []);
  const settingUp =
    agents.data !== undefined && (list.length === 0 || list.some((agent) => ['waiting', 'expired'].includes(connectorState(agent, now).kind)));

  return (
    <>
      <PageHeader
        title="Connectors"
        description="The small program on a shop PC that sends each order to its printers."
        actions={
          <>
            <DownloadMenu />
            {agents.data && !settingUp ? (
              <Button variant="ghost" onClick={() => setHow(true)}>
                <CircleHelpIcon aria-hidden />
                How it works
              </Button>
            ) : null}
            <OwnerOnly>
              {(allowed) => (
                <Button disabled={!allowed} onClick={() => setAdding(true)}>
                  <PlusIcon aria-hidden />
                  Add connector
                </Button>
              )}
            </OwnerOnly>
          </>
        }
      />

      {agents.isPending ? <PageSkeleton rows={1} /> : null}
      {agents.isError ? <ErrorAlert error={agents.error} onRetry={() => void agents.refetch()} /> : null}
      {agents.data ? (
        list.length === 0 ? (
          <p className="text-muted-foreground border-hairline border-y py-6">No connectors yet. Add one for each location, on a PC that stays on.</p>
        ) : (
          <Table className="min-w-[760px] table-fixed">
            <TableHeader>
              <TableRow>
                <TableHead className="w-[32%]">Connector</TableHead>
                <TableHead className="w-[34%]">Status</TableHead>
                <TableHead className="w-[10%]">Printers</TableHead>
                <TableHead className="w-[10%]">Version</TableHead>
                <TableHead className="w-[14%]">
                  <span className="sr-only">Next step</span>
                </TableHead>
                {canManage ? (
                  <TableHead className="w-12">
                    <span className="sr-only">Revoke</span>
                  </TableHead>
                ) : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map((agent) => {
                const state = connectorState(agent, now);
                return (
                  <TableRow key={agent.id}>
                    <TableCell>
                      <div className="flex min-w-0 items-center gap-3">
                        <ConnectorGlyph tone={state.tone} live={state.live} />
                        <div className="grid min-w-0">
                          <Link href={connectorPath(tenantId, agent.id)} className="hover:text-primary truncate font-semibold">
                            {agent.name}
                          </Link>
                          <span className="text-muted-foreground truncate text-[13px]">{agent.location.name}</span>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      <StatusText tone={state.tone} glyph={state.glyph} label={state.label} detail={connectorDetail(agent, now)} />
                    </TableCell>
                    <TableCell className="tabular-nums">{agent.status === 'PAIRED' ? agent.printers.length : '—'}</TableCell>
                    <TableCell className="font-mono text-[13px]">{agent.agentVersion ?? '—'}</TableCell>
                    <TableCell className="text-right">
                      <NextStep agent={agent} state={state} code={code} now={now} />
                    </TableCell>
                    {canManage ? (
                      <TableCell className="text-right">
                        {agent.status !== 'REVOKED' ? <RevokeAction name={agent.name} onClick={() => setRevoking(agent)} /> : null}
                      </TableCell>
                    ) : null}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )
      ) : null}

      {settingUp ? (
        <Section title="Set up a location in 5 steps" description="Steps 1 and 3 happen on the shop's PC.">
          <div className="border-border border-t pt-6">
            <SetupGuide />
          </div>
        </Section>
      ) : null}

      <AddConnectorDialog open={adding} onOpenChange={setAdding} onCreated={code.show} />
      {revoking ? <RevokeConnectorDialog agent={revoking} open onOpenChange={(open) => !open && setRevoking(null)} /> : null}
      <Dialog open={how} onOpenChange={setHow}>
        <DialogContent className="sm:max-w-[880px]">
          <DialogHeader>
            <DialogTitle>How a connector works</DialogTitle>
            <DialogDescription>Steps 1 and 3 happen on the shop&apos;s PC.</DialogDescription>
          </DialogHeader>
          <SetupGuide />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setHow(false)}>
              Close
            </Button>
            <OwnerOnly>
              {(allowed) => (
                <Button
                  disabled={!allowed}
                  onClick={() => {
                    setHow(false);
                    setAdding(true);
                  }}
                >
                  <PlusIcon aria-hidden />
                  Add connector
                </Button>
              )}
            </OwnerOnly>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {code.dialog}
    </>
  );
}

/**
 * The one step a row offers (connectorState.next): find its printers (the search starts here and its result shows
 * on the connector's page), get a new pairing code, or open it.
 */
function NextStep({ agent, state, code, now }: { agent: AgentResponse; state: ConnectorState; code: PairingCode; now: number }) {
  const { tenantId } = useShop();
  const router = useRouter();
  const search = useStartDiscovery(tenantId, agent.id);

  if (state.next === 'find' && canSearch(agent)) {
    return (
      <OwnerOnly>
        {(allowed) => (
          <Button
            variant="outline"
            size="sm"
            aria-label={`Find printers with ${agent.name}`}
            disabled={!allowed || search.isPending}
            onClick={() => search.mutate([], { onSuccess: () => router.push(connectorPath(tenantId, agent.id)) })}
          >
            {search.isPending ? <LoaderCircleIcon className="animate-spin" aria-hidden /> : <SearchIcon aria-hidden />}
            Find printers
          </Button>
        )}
      </OwnerOnly>
    );
  }
  if (state.next === 'code') {
    return <NewCodeButton agent={agent} code={code} now={now} label="New code" ariaLabel={`New pairing code for ${agent.name}`} size="sm" />;
  }
  return (
    <Button asChild variant="outline" size="sm">
      <Link href={connectorPath(tenantId, agent.id)} aria-label={`Open ${agent.name}`}>
        Open
      </Link>
    </Button>
  );
}

/** Removing a connector is revoking it (D-155): last in its row, red only on hover; the name read aloud says which. */
function RevokeAction({ name, onClick }: { name: string; onClick: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon" className="hover:text-destructive size-9" aria-label={`Revoke ${name}`} onClick={onClick}>
          <BanIcon aria-hidden />
        </Button>
      </TooltipTrigger>
      <TooltipContent>Revoke connector</TooltipContent>
    </Tooltip>
  );
}
