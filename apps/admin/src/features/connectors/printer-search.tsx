'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import type { AgentResponse, DiscoveredPrinterResponse, PrinterDiscoveryResponse } from '@selfprint/api-contract';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CircleHelpIcon, ExternalLinkIcon, LinkIcon, LoaderCircleIcon, PlusIcon, SearchIcon, TriangleAlertIcon } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { ErrorAlert } from '@/components/app/error-alert';
import { TextField } from '@/components/app/form-fields';
import { OwnerOnly } from '@/components/app/owner-only';
import { Section } from '@/components/app/section';
import { StatusDot } from '@/components/app/status-dot';
import { PrinterGlyph, printerShape } from '@/components/art/glyphs';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useApi } from '@/lib/api/api-provider';
import { ERROR_TEXT, errorText } from '@/lib/api/error-messages';
import { queryKeys } from '@/lib/api/query-keys';
import { FORM_ZOD_OPTIONS } from '@/lib/forms';
import { formatTime } from '@/lib/format';
import { DISCOVERY_STATUS_LABEL } from '@/lib/labels';
import type { Tone } from '@/lib/tone';
import { printerPath, printersPath } from '@/lib/routes';
import { NAME_MAX, printerFromDevice, printerReadiness, savePrinterError, suggestedPrinterName, vendorFromDevice } from '../printers/printer-rules';
import { usePrinters, useRefreshPrinters } from '../printers/use-printers';
import { useShop } from '../shops/shop-context';
import { canLinkDevice, discoveryError, parseProbeInput, printerSettingsUrl, searchBlockedReason } from './connector-rules';
import { DiscoveredDevice, DiscoveredDeviceFeatures } from './discovered-device';
import { useDiscovery, useStartDiscovery } from './use-discovery';

const ProbeForm = z.object({
  probe: z.string().superRefine((text, ctx) => {
    const parsed = parseProbeInput(text);
    if (!parsed.ok) ctx.addIssue({ code: 'custom', message: parsed.message });
  }),
});

const SEARCH_TONE: Record<PrinterDiscoveryResponse['status'], Tone> = { PENDING: 'idle', DONE: 'ok', EXPIRED: 'warn' };

/**
 * Find printers on the connector's network (AGENTS.md §6, D-131, D-132): the whole network, or the addresses typed.
 * Each device found can be added as a new printer or linked to one already added (D-134). Everything a device
 * says comes from the LAN: it is only ever rendered as text (D-144).
 */
export function PrinterSearch({ agent }: { agent: AgentResponse }) {
  const { tenantId } = useShop();
  const discovery = useDiscovery(tenantId, agent.id);
  const search = useStartDiscovery(tenantId, agent.id);
  const form = useForm({ resolver: zodResolver(ProbeForm, FORM_ZOD_OPTIONS), defaultValues: { probe: '' } });
  const blocked = searchBlockedReason(agent);
  const searching = search.isPending || discovery.data?.status === 'PENDING';

  return (
    <Section
      title="Find printers"
      description={`${agent.name} looks for printers on the shop's network. Add the new ones, or link one to a printer you already added.`}
    >
      <div className="border-border grid gap-6 border-t pt-4">
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(({ probe }) => {
              const parsed = parseProbeInput(probe);
              if (parsed.ok) search.mutate(parsed.probe);
            })}
            className="grid max-w-3xl gap-3"
          >
            <TextField
              control={form.control}
              name="probe"
              label="Printer addresses (optional)"
              description="Leave it empty to search the whole network. If a printer doesn't show up, type its address, like 192.168.1.80. Up to 10, separated by commas."
              placeholder="192.168.1.80"
              autoComplete="off"
              spellCheck={false}
              disabled={blocked !== null}
            />
            <div className="flex flex-wrap items-center gap-3">
              <OwnerOnly>
                {(allowed) => (
                  <Button type="submit" disabled={!allowed || blocked !== null || searching}>
                    {searching ? <LoaderCircleIcon className="animate-spin" aria-hidden /> : <SearchIcon aria-hidden />}
                    {searching ? 'Searching…' : 'Find printers'}
                  </Button>
                )}
              </OwnerOnly>
              {blocked ? <p className="text-muted-foreground text-sm">{blocked}</p> : null}
            </div>
          </form>
        </Form>
        {discovery.isPending ? <Skeleton className="h-24 w-full" /> : null}
        {discovery.isError ? <ErrorAlert error={discovery.error} describe={discoveryError} onRetry={() => void discovery.refetch()} /> : null}
        {discovery.data === null ? <p className="text-muted-foreground text-sm">{ERROR_TEXT.discoveryNotFound}</p> : null}
        {discovery.data ? <SearchResult agent={agent} discovery={discovery.data} canSearchAgain={blocked === null} /> : null}
      </div>
    </Section>
  );
}

function SearchResult({ agent, discovery, canSearchAgain }: { agent: AgentResponse; discovery: PrinterDiscoveryResponse; canSearchAgain: boolean }) {
  return (
    <div className="grid gap-4" aria-live="polite">
      <p className="text-ink-soft flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm">
        <strong className="text-foreground inline-flex items-center gap-2 font-semibold">
          <StatusDot tone={SEARCH_TONE[discovery.status]} />
          {DISCOVERY_STATUS_LABEL[discovery.status]}
        </strong>
        <span>
          Last search started at {formatTime(discovery.requestedAt)}
          {discovery.probe.length > 0 ? `, also checking ${discovery.probe.join(', ')}` : ''}.
        </span>
      </p>

      {discovery.status === 'PENDING' ? (
        <p role="status" className="text-ink-soft flex items-center gap-2.5 text-sm">
          <LoaderCircleIcon className="text-primary size-4 animate-spin" aria-hidden />
          {discovery.deliveredAt ? `${agent.name} is looking for printers on its network. It can take up to 30 seconds.` : `Waiting for ${agent.name} to get the request…`}
        </p>
      ) : null}

      {discovery.status === 'EXPIRED' ? (
        <p className="text-warning-foreground flex items-start gap-2 text-sm">
          <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
          {agent.name} didn&apos;t answer in time. Check that the shop&apos;s PC is on{canSearchAgain ? ', then search again.' : '.'}
        </p>
      ) : null}

      {discovery.status === 'DONE' ? (
        discovery.printers.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            No printers answered. Check that the printer is on and on the same network as the PC, or type its address above and search again.
          </p>
        ) : (
          <Table className="min-w-[680px]">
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
                  <TableCell className="max-w-80 whitespace-normal">
                    <span className="flex items-start gap-3">
                      <PrinterGlyph tone="idle" shape={printerShape(vendorFromDevice(device.makeAndModel))} />
                      <DiscoveredDevice device={device} />
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    <DiscoveredDeviceFeatures device={device} />
                  </TableCell>
                  <TableCell className="text-right whitespace-normal">
                    <DeviceActions agent={agent} device={device} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )
      ) : null}

      {discovery.unreachable.length > 0 ? (
        <div className="text-warning-foreground grid gap-1 text-sm">
          <p className="flex items-center gap-2 font-semibold">
            <TriangleAlertIcon className="size-4 shrink-0" aria-hidden />
            No printer answered at these addresses
          </p>
          <ul className="pl-6 font-mono text-xs">
            {discovery.unreachable.map((address) => (
              <li key={address}>{address}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

type DeviceDialog = 'add' | 'link';

/** What can be done with a device found: see the printer it already is, add it, link it, or learn why not. */
function DeviceActions({ agent, device }: { agent: AgentResponse; device: DiscoveredPrinterResponse }) {
  const { tenantId } = useShop();
  const [dialog, setDialog] = useState<DeviceDialog | null>(null);
  if (device.linkedPrinter) {
    return (
      <span className="text-sm">
        Added as{' '}
        <Link href={printerPath(tenantId, device.linkedPrinter.id)} className="text-primary font-semibold underline-offset-4 hover:underline">
          {device.linkedPrinter.name}
        </Link>
      </span>
    );
  }
  if (!canLinkDevice(device)) return <NoPdfHelp device={device} />;
  const openOnly = (which: DeviceDialog) => (open: boolean) => setDialog(open ? which : null);
  return (
    <OwnerOnly>
      {(allowed) => (
        <span className="inline-flex flex-wrap justify-end gap-2">
          <Button variant="outline" size="sm" disabled={!allowed} onClick={() => setDialog('add')}>
            <PlusIcon aria-hidden />
            Add printer
          </Button>
          <Button variant="ghost" size="sm" disabled={!allowed} onClick={() => setDialog('link')}>
            <LinkIcon aria-hidden />
            Link to…
          </Button>
          <AddFoundPrinterDialog agent={agent} device={device} open={dialog === 'add'} onOpenChange={openOnly('add')} />
          <LinkDeviceDialog agent={agent} device={device} open={dialog === 'link'} onOpenChange={openOnly('link')} />
        </span>
      )}
    </OwnerOnly>
  );
}

/** The device found, as the dialogs show it: its drawing, what it calls itself and its address. */
function FoundDevice({ device }: { device: DiscoveredPrinterResponse }) {
  return (
    <div className="border-hairline flex items-start gap-3 border-y py-3">
      <PrinterGlyph tone="idle" shape={printerShape(vendorFromDevice(device.makeAndModel))} />
      <DiscoveredDevice device={device} />
    </div>
  );
}

/** A new printer from the device found, already linked (D-134): one POST with its name, the connector and the device. */
function AddFoundPrinterDialog({
  agent,
  device,
  open,
  onOpenChange,
}: {
  agent: AgentResponse;
  device: DiscoveredPrinterResponse;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { tenantId } = useShop();
  const api = useApi();
  const router = useRouter();
  const refresh = useRefreshPrinters(tenantId);
  const [name, setName] = useState(() => suggestedPrinterName(device));
  const nameId = useId();
  const nameOk = name.trim().length > 0 && name.trim().length <= NAME_MAX;

  const create = useMutation({
    mutationFn: () =>
      api('createPrinter', {
        params: { tenantId },
        body: { ...printerFromDevice(device, { name, locationId: agent.location.id, agentId: agent.id }), enabled: true },
      }),
    onSuccess: async (printer) => {
      await refresh();
      onOpenChange(false);
      toast.success(`${printer.name} added.`, {
        description: printerReadiness(printer).detail,
        action: { label: 'Open printer', onClick: () => router.push(printerPath(tenantId, printer.id)) },
      });
    },
    onError: (error) => toast.error(errorText(error, savePrinterError)),
  });

  return (
    <Dialog open={open} onOpenChange={(next) => !create.isPending && onOpenChange(next)}>
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>Add this printer</DialogTitle>
          <DialogDescription>
            It goes in {agent.location.name} and prints through {agent.name}.
          </DialogDescription>
        </DialogHeader>
        <FoundDevice device={device} />
        <div className="grid gap-2">
          <Label htmlFor={nameId}>Name customers will see</Label>
          <Input id={nameId} value={name} onChange={(event) => setName(event.target.value)} maxLength={NAME_MAX} autoComplete="off" />
          <p className="text-muted-foreground text-[13px]">It starts without prices, so customers can&apos;t order from it until you add them.</p>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={create.isPending}>
            Cancel
          </Button>
          <Button disabled={!nameOk || create.isPending} onClick={() => create.mutate()}>
            {create.isPending ? 'Adding…' : 'Add printer'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Links a found device to a printer of the connector's location: PATCH …/printers/:id with { agentId, ippUri: uri,
 * deviceUuid } (D-134). Printers of other locations aren't offered: the API would answer AGENT_IN_OTHER_LOCATION.
 */
function LinkDeviceDialog({
  agent,
  device,
  open,
  onOpenChange,
}: {
  agent: AgentResponse;
  device: DiscoveredPrinterResponse;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { tenantId } = useShop();
  const api = useApi();
  const queryClient = useQueryClient();
  const refresh = useRefreshPrinters(tenantId);
  const printers = usePrinters(tenantId);
  const [printerId, setPrinterId] = useState('');
  const selectId = useId();
  const candidates = (printers.data ?? []).filter((printer) => printer.location.id === agent.location.id);
  const chosen = candidates.find((printer) => printer.id === printerId);

  const link = useMutation({
    mutationFn: (id: string) =>
      api('updatePrinter', { params: { tenantId, printerId: id }, body: { agentId: agent.id, ippUri: device.uri, deviceUuid: device.deviceUuid } }),
    onSuccess: async (updated) => {
      queryClient.setQueryData(queryKeys.printer(tenantId, updated.id), updated);
      await refresh();
      onOpenChange(false);
      toast.success(`${updated.name} is linked.`, { description: 'It shows Offline until the connector reports it, in a minute or so.' });
    },
    onError: (error) => toast.error(errorText(error, savePrinterError)),
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (link.isPending) return;
        if (next) setPrinterId('');
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>Link to a printer you added</DialogTitle>
          <DialogDescription>Choose which of your printers this is. Its orders will print here.</DialogDescription>
        </DialogHeader>
        <FoundDevice device={device} />
        {printers.isPending ? <Skeleton className="h-9 w-full" /> : null}
        {printers.isError ? <ErrorAlert error={printers.error} onRetry={() => void printers.refetch()} /> : null}
        {printers.data && candidates.length === 0 ? (
          <p className="text-sm">
            There are no printers in {agent.location.name} yet. Use &ldquo;Add printer&rdquo; instead, or{' '}
            <Link href={printersPath(tenantId)} className="text-primary font-semibold underline-offset-4 hover:underline">
              see Locations &amp; printers
            </Link>
            .
          </p>
        ) : null}
        {candidates.length > 0 ? (
          <div className="grid gap-2">
            <Label htmlFor={selectId}>Your printer</Label>
            <Select value={printerId} onValueChange={setPrinterId}>
              <SelectTrigger id={selectId} className="w-full">
                <SelectValue placeholder="Choose a printer" />
              </SelectTrigger>
              <SelectContent>
                {candidates.map((printer) => (
                  <SelectItem key={printer.id} value={printer.id}>
                    {printer.name}
                    {printer.linked ? ' (already linked)' : ''}
                    {printer.enabled ? '' : ' (off)'}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-muted-foreground text-[13px]">Only printers in {agent.location.name}, the connector&apos;s location, are listed.</p>
            {chosen?.linked ? (
              <p className="text-warning-foreground flex items-start gap-2 text-sm">
                <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
                {chosen.name} is already linked to another device. It will print on this one instead.
              </p>
            ) : null}
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={link.isPending}>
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
 * Pilot: a found device that says it doesn't take PDF. Explains why it can't be added and what the shop can do,
 * with a link to the printer's own settings page on the shop's network (it only opens from a PC in the shop).
 */
function NoPdfHelp({ device }: { device: DiscoveredPrinterResponse }) {
  const [open, setOpen] = useState(false);
  const settingsUrl = printerSettingsUrl(device.host);
  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        <CircleHelpIcon aria-hidden />
        Why can&apos;t I add it?
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-[560px]">
          <DialogHeader>
            <DialogTitle>This printer can&apos;t take PDF files yet</DialogTitle>
            <DialogDescription>
              PrintGlider sends every job as a PDF. When the connector asked {device.makeAndModel || device.name || 'this printer'} which formats it
              accepts, PDF wasn&apos;t on its list, so jobs sent to it would fail.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 text-sm">
            <p className="font-semibold">What you can do</p>
            <ol className="grid list-decimal gap-2 pl-5">
              <li>
                Open the printer&apos;s settings page from a PC in the shop, and look for a PDF option under the print or network settings. Many
                printers ship with it turned off; some call it &ldquo;PDF emulation&rdquo;.
              </li>
              <li>Turn it on and save. Some printers need a restart.</li>
              <li>Come back here and press &ldquo;Find printers&rdquo; again. If it now accepts PDF, you can add it.</li>
            </ol>
            <p className="text-muted-foreground">
              If the printer has no PDF option, it can&apos;t take PrintGlider orders yet. Support for printers without PDF is planned: write to us
              with the model.
            </p>
          </div>
          <DialogFooter>
            {settingsUrl ? (
              <Button asChild variant="outline">
                <a href={settingsUrl} target="_blank" rel="noreferrer noopener">
                  <ExternalLinkIcon aria-hidden />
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
    </>
  );
}
