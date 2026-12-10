'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import type { AgentResponse, DiscoveredPrinterResponse, PairingCodeResponse, PrinterDiscoveryResponse } from '@selfprint/api-contract';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftIcon, BanIcon, CircleHelpIcon, ExternalLinkIcon, KeyRoundIcon, LinkIcon, LoaderCircleIcon, SearchIcon, TriangleAlertIcon } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { ErrorAlert } from '@/components/app/error-alert';
import { TextField } from '@/components/app/form-fields';
import { PageSkeleton } from '@/components/app/loading';
import { OwnerOnly } from '@/components/app/owner-only';
import { PageHeader } from '@/components/app/page-header';
import { AgentStatusBadge, OnlineBadge } from '@/components/app/status-badges';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useApi } from '@/lib/api/api-provider';
import { ERROR_TEXT, errorText } from '@/lib/api/error-messages';
import { queryKeys } from '@/lib/api/query-keys';
import { FORM_ZOD_OPTIONS } from '@/lib/forms';
import { formatDateTime, formatTime } from '@/lib/format';
import { DISCOVERY_STATUS_LABEL } from '@/lib/labels';
import { connectorsPath, printerPath, printersPath } from '@/lib/routes';
import { savePrinterError } from '../printers/printer-rules';
import { usePrinters, useRefreshPrinters } from '../printers/use-printers';
import { useShop } from '../shops/shop-context';
import {
  agentStatusHelp,
  canLinkDevice,
  discoveryError,
  pairingCodeError,
  parseProbeInput,
  revokeSummary,
  searchBlockedReason,
} from './connector-rules';
import { DiscoveredDevice, DiscoveredDeviceFeatures } from './discovered-device';
import { PairingCodeDialog } from './pairing-code-dialog';
import { useAgents } from './use-agents';
import { useDiscovery, useStartDiscovery } from './use-discovery';

/** One connector. The API has no GET for a single one: it comes from the list, which is small and polled anyway. */
export function ConnectorPage({ agentId }: { agentId: string }) {
  const { tenantId } = useShop();
  const agents = useAgents(tenantId);

  const back = (
    <Button asChild variant="ghost" size="sm" className="w-fit">
      <Link href={connectorsPath(tenantId)}>
        <ArrowLeftIcon />
        Connectors
      </Link>
    </Button>
  );

  if (agents.isPending) return <PageSkeleton />;
  if (agents.isError) {
    return (
      <div className="grid gap-6">
        <PageHeader title="Connector" back={back} />
        <ErrorAlert error={agents.error} onRetry={() => void agents.refetch()} />
      </div>
    );
  }

  const agent = agents.data.find((candidate) => candidate.id === agentId);
  if (!agent) {
    return (
      <div className="grid gap-6">
        <PageHeader title="Connector" back={back} />
        <Alert variant="destructive">
          <TriangleAlertIcon />
          <AlertTitle>{ERROR_TEXT.agentNotFound}</AlertTitle>
        </Alert>
      </div>
    );
  }

  return (
    <div className="grid gap-6">
      <PageHeader
        back={back}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {agent.name}
            <AgentStatusBadge status={agent.status} />
            {agent.status === 'PAIRED' ? <OnlineBadge online={agent.online} /> : null}
          </span>
        }
        description={agentStatusHelp(agent)}
      />
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <DetailsCard agent={agent} />
        <PairingCard agent={agent} />
      </div>
      <DiscoveryCard agent={agent} />
    </div>
  );
}

function DetailsCard({ agent }: { agent: AgentResponse }) {
  const { tenantId } = useShop();
  return (
    <Card>
      <CardHeader>
        <CardTitle>About this connector</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
          <dt className="text-muted-foreground">Location</dt>
          <dd>{agent.location.name}</dd>
          <dt className="text-muted-foreground">Last seen</dt>
          <dd>{agent.lastSeenAt ? formatDateTime(agent.lastSeenAt) : 'Never'}</dd>
          <dt className="text-muted-foreground">Program version</dt>
          <dd className="font-mono text-xs">{agent.agentVersion ?? '—'}</dd>
          {agent.status === 'WAITING_FOR_PAIRING' && agent.pairingExpiresAt ? (
            <>
              <dt className="text-muted-foreground">Code expires</dt>
              <dd>{formatDateTime(agent.pairingExpiresAt)}</dd>
            </>
          ) : null}
          {agent.revokedAt ? (
            <>
              <dt className="text-muted-foreground">Revoked</dt>
              <dd>{formatDateTime(agent.revokedAt)}</dd>
            </>
          ) : null}
          <dt className="text-muted-foreground">Added</dt>
          <dd>{formatDateTime(agent.createdAt)}</dd>
          <dt className="text-muted-foreground">Linked printers</dt>
          <dd>
            {agent.printers.length === 0 ? (
              'None yet'
            ) : (
              <ul className="grid gap-1">
                {agent.printers.map((printer) => (
                  <li key={printer.id}>
                    <Link href={printerPath(tenantId, printer.id)} className="underline-offset-4 hover:underline">
                      {printer.name}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </dd>
        </dl>
      </CardContent>
    </Card>
  );
}

/** A new pairing code (new PC, lost or expired code) and revoking for good (D-118). Both ask first. */
function PairingCard({ agent }: { agent: AgentResponse }) {
  const { tenantId } = useShop();
  const api = useApi();
  const queryClient = useQueryClient();
  const [pairing, setPairing] = useState<PairingCodeResponse | null>(null);

  const newCode = useMutation({
    mutationFn: () => api('newAgentPairingCode', { params: { tenantId, agentId: agent.id } }),
    onSuccess: async (result) => {
      setPairing(result);
      await queryClient.invalidateQueries({ queryKey: queryKeys.agents(tenantId) });
    },
    onError: (error) => toast.error(errorText(error, pairingCodeError)),
  });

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

  if (agent.status === 'REVOKED') {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Pairing</CardTitle>
          <CardDescription>A revoked connector can&apos;t be paired again.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const paired = agent.status === 'PAIRED';
  const printers = agent.printers.length;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Pairing</CardTitle>
        <CardDescription>
          {paired
            ? 'Moving the connector to another PC? Get a new code and type it there.'
            : "Get a new code if the last one expired or you didn't keep it."}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap justify-end gap-2">
        <PairingCodeDialog pairing={pairing} onClose={() => setPairing(null)} />
        <OwnerOnly>
          {(allowed) =>
            allowed ? (
              <ConfirmDialog
                trigger={
                  <Button variant="outline">
                    <KeyRoundIcon />
                    New pairing code
                  </Button>
                }
                title="Get a new pairing code?"
                description={
                  paired
                    ? 'The connector installed now stops working at once, and its printers take no orders until you type the new code on a PC.'
                    : 'The code you have now stops working.'
                }
                confirmLabel="Get a new code"
                destructive={paired}
                onConfirm={() => newCode.mutateAsync()}
              />
            ) : (
              <Button variant="outline" disabled>
                <KeyRoundIcon />
                New pairing code
              </Button>
            )
          }
        </OwnerOnly>
        <OwnerOnly>
          {(allowed) =>
            allowed ? (
              <ConfirmDialog
                trigger={
                  <Button variant="outline" className="text-destructive">
                    <BanIcon />
                    Revoke
                  </Button>
                }
                title="Revoke this connector for good?"
                description={`It can't connect again${
                  printers > 0 ? `, its ${printers === 1 ? 'printer stops' : `${printers} printers stop`} taking orders until you link ${printers === 1 ? 'it' : 'them'} to another connector` : ''
                }, and the orders it hasn't finished go to Needs attention. This can't be undone.`}
                confirmLabel="Revoke"
                destructive
                onConfirm={() => revoke.mutateAsync()}
              />
            ) : (
              <Button variant="outline" disabled>
                <BanIcon />
                Revoke
              </Button>
            )
          }
        </OwnerOnly>
      </CardContent>
    </Card>
  );
}

const ProbeForm = z.object({
  probe: z.string().superRefine((text, ctx) => {
    const parsed = parseProbeInput(text);
    if (!parsed.ok) ctx.addIssue({ code: 'custom', message: parsed.message });
  }),
});

/** Find printers on the connector's network and link them (AGENTS.md §6, D-131, D-132, D-134). */
function DiscoveryCard({ agent }: { agent: AgentResponse }) {
  const { tenantId } = useShop();
  const discovery = useDiscovery(tenantId, agent.id);
  const search = useStartDiscovery(tenantId, agent.id);
  const form = useForm({ resolver: zodResolver(ProbeForm, FORM_ZOD_OPTIONS), defaultValues: { probe: '' } });

  const blocked = searchBlockedReason(agent);
  const searching = search.isPending || discovery.data?.status === 'PENDING';

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <SearchIcon className="size-4" aria-hidden />
          Find printers
        </CardTitle>
        <CardDescription>
          The connector looks for printers on your shop&apos;s network. Then link each one to a printer of {agent.location.name}.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6">
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(({ probe }) => {
              const parsed = parseProbeInput(probe);
              if (parsed.ok) search.mutate(parsed.probe);
            })}
            className="grid gap-4"
          >
            <TextField
              control={form.control}
              name="probe"
              label="Printer addresses (optional)"
              description="Leave empty to search the whole network. If a printer doesn't show up, type its address (e.g. 192.168.1.80). Up to 10, separated by commas."
              placeholder="192.168.1.80"
              autoComplete="off"
              spellCheck={false}
              disabled={blocked !== null}
            />
            <div className="flex flex-wrap-reverse items-center justify-end gap-3">
              {blocked ? <p className="text-muted-foreground mr-auto text-sm">{blocked}</p> : null}
              <OwnerOnly>
                {(allowed) => (
                  <Button type="submit" disabled={!allowed || blocked !== null || searching}>
                    {searching ? <LoaderCircleIcon className="animate-spin" /> : <SearchIcon />}
                    {searching ? 'Searching…' : 'Find printers'}
                  </Button>
                )}
              </OwnerOnly>
            </div>
          </form>
        </Form>
        {discovery.isPending ? <Skeleton className="h-24 w-full" /> : null}
        {discovery.isError ? <ErrorAlert error={discovery.error} describe={discoveryError} onRetry={() => void discovery.refetch()} /> : null}
        {discovery.data === null ? <p className="text-muted-foreground text-sm">{ERROR_TEXT.discoveryNotFound}</p> : null}
        {discovery.data ? <DiscoveryResult agent={agent} discovery={discovery.data} canSearchAgain={blocked === null} /> : null}
      </CardContent>
    </Card>
  );
}

function DiscoveryResult({ agent, discovery, canSearchAgain }: { agent: AgentResponse; discovery: PrinterDiscoveryResponse; canSearchAgain: boolean }) {
  return (
    <section className="grid gap-4" aria-live="polite">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge variant={discovery.status === 'EXPIRED' ? 'warning' : 'outline'}>{DISCOVERY_STATUS_LABEL[discovery.status]}</Badge>
        <span className="text-muted-foreground">
          Last search started at {formatTime(discovery.requestedAt)}
          {discovery.probe.length > 0 ? `, also checking ${discovery.probe.join(', ')}` : ''}.
        </span>
      </div>

      {discovery.status === 'PENDING' ? (
        <p className="text-muted-foreground flex items-center gap-2 text-sm">
          <LoaderCircleIcon className="size-4 animate-spin" aria-hidden />
          {discovery.deliveredAt
            ? "Searching the shop's network. It can take up to 30 seconds."
            : 'Waiting for the connector to get the request…'}
        </p>
      ) : null}

      {discovery.status === 'EXPIRED' ? (
        <Alert variant="warning">
          <TriangleAlertIcon />
          <AlertDescription>
            The connector didn&apos;t answer in time. Check that the shop&apos;s PC is on
            {canSearchAgain ? ' and search again.' : '.'}
          </AlertDescription>
        </Alert>
      ) : null}

      {discovery.status === 'DONE' ? (
        discovery.printers.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            No printers found. Check that the printer is on and on the same network, or type its IP address above and search again.
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Printer found</TableHead>
                <TableHead>What it can do</TableHead>
                <TableHead className="text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {discovery.printers.map((device) => (
                <TableRow key={device.uri}>
                  <TableCell className="max-w-72 whitespace-normal">
                    <DiscoveredDevice device={device} />
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    <DiscoveredDeviceFeatures device={device} />
                  </TableCell>
                  <TableCell className="text-right whitespace-normal">
                    <DeviceLinkCell agent={agent} device={device} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )
      ) : null}

      {discovery.unreachable.length > 0 ? (
        <Alert variant="warning">
          <TriangleAlertIcon />
          <AlertTitle>No printer answered at these addresses</AlertTitle>
          <AlertDescription>
            <ul className="font-mono text-xs">
              {discovery.unreachable.map((address) => (
                <li key={address}>{address}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}
    </section>
  );
}

function DeviceLinkCell({ agent, device }: { agent: AgentResponse; device: DiscoveredPrinterResponse }) {
  const { tenantId } = useShop();
  if (device.linkedPrinter) {
    return (
      <span className="text-sm">
        Linked to{' '}
        <Link href={printerPath(tenantId, device.linkedPrinter.id)} className="font-medium underline-offset-4 hover:underline">
          {device.linkedPrinter.name}
        </Link>
      </span>
    );
  }
  if (!canLinkDevice(device)) {
    return <NoPdfHelp device={device} />;
  }
  return (
    <OwnerOnly>
      {(allowed) =>
        allowed ? (
          <LinkDeviceDialog agent={agent} device={device} />
        ) : (
          <Button variant="outline" size="sm" disabled>
            <LinkIcon />
            Link to…
          </Button>
        )
      }
    </OwnerOnly>
  );
}

/**
 * Links a found device to a printer of the connector's location: PATCH …/printers/:id with { agentId, ippUri: uri,
 * deviceUuid } (D-134). Printers of other locations aren't offered: the API would answer AGENT_IN_OTHER_LOCATION.
 */
function LinkDeviceDialog({ agent, device }: { agent: AgentResponse; device: DiscoveredPrinterResponse }) {
  const { tenantId } = useShop();
  const api = useApi();
  const queryClient = useQueryClient();
  const refresh = useRefreshPrinters(tenantId);
  const printers = usePrinters(tenantId);
  const [open, setOpen] = useState(false);
  const [printerId, setPrinterId] = useState('');

  const candidates = (printers.data ?? []).filter((printer) => printer.location.id === agent.location.id);
  const chosen = candidates.find((printer) => printer.id === printerId);

  const link = useMutation({
    mutationFn: (id: string) =>
      api('updatePrinter', {
        params: { tenantId, printerId: id },
        body: { agentId: agent.id, ippUri: device.uri, deviceUuid: device.deviceUuid },
      }),
    onSuccess: async (updated) => {
      queryClient.setQueryData(queryKeys.printer(tenantId, updated.id), updated);
      await refresh();
      setOpen(false);
      toast.success(`${updated.name} is linked. It shows Offline until the connector reports it, in a minute or so.`);
    },
    onError: (error) => toast.error(errorText(error, savePrinterError)),
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (link.isPending) return;
        setOpen(next);
        if (next) setPrinterId('');
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <LinkIcon />
          Link to…
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Link this printer</DialogTitle>
          <DialogDescription>Choose which of your printers this is. Its orders will print here.</DialogDescription>
        </DialogHeader>
        <div className="bg-muted rounded-md p-3 text-sm">
          <DiscoveredDevice device={device} />
        </div>
        {printers.isPending ? <Skeleton className="h-9 w-full" /> : null}
        {printers.isError ? <ErrorAlert error={printers.error} onRetry={() => void printers.refetch()} /> : null}
        {printers.data && candidates.length === 0 ? (
          <p className="text-sm">
            There are no printers in {agent.location.name} yet.{' '}
            <Link href={printersPath(tenantId)} className="font-medium underline underline-offset-4">
              Add one
            </Link>{' '}
            and come back to link it.
          </p>
        ) : null}
        {candidates.length > 0 ? (
          <div className="grid gap-2">
            <Label htmlFor="link-printer">Your printer</Label>
            <Select value={printerId} onValueChange={setPrinterId}>
              <SelectTrigger id="link-printer" className="w-full">
                <SelectValue placeholder="Choose a printer" />
              </SelectTrigger>
              <SelectContent>
                {candidates.map((printer) => (
                  <SelectItem key={printer.id} value={printer.id}>
                    {printer.name}
                    {printer.linked ? ' (already linked)' : ''}
                    {printer.enabled ? '' : ' (disabled)'}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-muted-foreground text-sm">Only printers in {agent.location.name}, the connector&apos;s location, are listed.</p>
            {chosen?.linked ? (
              <Alert variant="warning">
                <TriangleAlertIcon />
                <AlertDescription>{chosen.name} is already linked to another printer. It will print on this one instead.</AlertDescription>
              </Alert>
            ) : null}
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={link.isPending}>
            Cancel
          </Button>
          <Button disabled={!chosen || link.isPending} onClick={() => chosen && link.mutate(chosen.id)}>
            {link.isPending ? 'Linking…' : 'Link'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Pilot: a found device that says it doesn't take PDF. Explains why it can't be linked and what the shop can do,
 * with a link to the printer's own settings page on the shop's network (it only opens from a PC in the shop).
 */
function NoPdfHelp({ device }: { device: DiscoveredPrinterResponse }) {
  const settingsUrl = printerSettingsUrl(device.host);
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <CircleHelpIcon />
          Why can&apos;t I link it?
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>This printer can&apos;t take PDF files yet</DialogTitle>
          <DialogDescription>
            PrintGlider sends every job as a PDF. When the connector asked {device.makeAndModel || device.name || 'this printer'}{' '}
            which formats it accepts, PDF wasn&apos;t on its list, so jobs sent to it would fail.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 text-sm">
          <p className="font-medium">What you can do</p>
          <ol className="grid list-decimal gap-2 pl-5">
            <li>
              Open the printer&apos;s settings page from a PC in the shop, and look for a PDF option under the print or network
              settings. Many printers ship with it turned off; some call it &ldquo;PDF emulation&rdquo;.
            </li>
            <li>Turn it on and save. Some printers need a restart.</li>
            <li>Come back here and press &ldquo;Find printers&rdquo; again. If it now accepts PDF, you can link it.</li>
          </ol>
          <p className="text-muted-foreground">
            If the printer has no PDF option, it can&apos;t take PrintGlider orders yet. Support for printers without PDF is
            planned: write to us with the model.
          </p>
        </div>
        <DialogFooter>
          {settingsUrl ? (
            <Button asChild variant="outline">
              <a href={settingsUrl} target="_blank" rel="noreferrer noopener">
                <ExternalLinkIcon />
                Open printer settings
                <span className="font-mono text-xs">{device.host}</span>
              </a>
            </Button>
          ) : (
            <span className="text-muted-foreground mr-auto text-sm">
              Printer address: <span className="font-mono text-xs">{device.host}</span>
            </span>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The host comes from the shop's network: untrusted. Only a bare IPv4 address or host name (optionally with a port)
 * becomes a link, rebuilt from the parsed URL; anything else is shown as text.
 */
export function printerSettingsUrl(host: string): string | null {
  if (!/^[A-Za-z0-9.-]{1,253}(:\d{1,5})?$/.test(host)) return null;
  try {
    const url = new URL(`http://${host}`);
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
    return `${url.protocol}//${url.host}`;
  } catch {
    return null;
  }
}
