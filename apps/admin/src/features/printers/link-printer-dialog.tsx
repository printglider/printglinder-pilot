'use client';

import type { PrinterPatchBody, PrinterResponse } from '@selfprint/api-contract';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LoaderCircleIcon, UnlinkIcon } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { ErrorAlert } from '@/components/app/error-alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useApi } from '@/lib/api/api-provider';
import { errorText } from '@/lib/api/error-messages';
import { queryKeys } from '@/lib/api/query-keys';
import { useNow } from '@/lib/use-now';
import { connectorState, locationConnector } from '../connectors/connector-rules';
import { LocationConnector } from '../connectors/location-connector';
import { useAgents } from '../connectors/use-agents';
import { useShop } from '../shops/shop-context';
import { activeFinderMode, type FinderMode } from './find-printer-rules';
import { PrinterFinder, useFinderChoice } from './printer-finder';
import { printerReadiness, savePrinterError } from './printer-rules';
import { useRefreshPrinters } from './use-printers';

/** Linking a printer that exists: every way but "later", which is where it already is. */
const LINK_MODES: readonly FinderMode[] = ['network', 'ip', 'address'];

/**
 * Link a printer to the real printer that prints its orders, or change it (D-134, D-153): through its location's
 * connector, found by a search of the network, by its IP address, or by its full address. One PATCH sets the
 * connector, the address and the device's uuid; an address saved without a check has no uuid (D-130). The API
 * checks the location (AGENT_IN_OTHER_LOCATION) and that no other printer has the device (DEVICE_ALREADY_LINKED).
 */
export function LinkPrinterDialog({ printer, open, onOpenChange }: { printer: PrinterResponse; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[640px]">
        <DialogHeader>
          <DialogTitle>{printer.linked ? `Change where ${printer.name} prints` : `Link ${printer.name}`}</DialogTitle>
          <DialogDescription>
            {printer.ippUri ? (
              <>
                It prints to <span className="font-mono break-all">{printer.ippUri}</span> now. Pick the printer that should print its orders.
              </>
            ) : (
              'Pick the printer at the shop that should print its orders.'
            )}
          </DialogDescription>
        </DialogHeader>
        {open ? <LinkBody printer={printer} onDone={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function LinkBody({ printer, onDone }: { printer: PrinterResponse; onDone: () => void }) {
  const { tenantId } = useShop();
  const api = useApi();
  const queryClient = useQueryClient();
  const refresh = useRefreshPrinters(tenantId);
  // Every few seconds while open: a PC turned on, or a connector just paired, opens the search without a reload.
  const agents = useAgents(tenantId, 5_000);
  const now = useNow(30_000);
  const [chosenMode, setChosenMode] = useState<FinderMode | null>(null);
  const [unlinking, setUnlinking] = useState(false);
  const connector = agents.data ? locationConnector(agents.data, printer.location.id, now) : null;
  const state = connector ? connectorState(connector, now) : null;
  const mode = activeFinderMode(chosenMode, LINK_MODES, connector && state ? { name: connector.name, kind: state.kind } : null);
  const { choice, onChoice } = useFinderChoice(mode, connector?.id ?? null);

  const link = useMutation({
    mutationFn: (body: PrinterPatchBody) => api('updatePrinter', { params: { tenantId, printerId: printer.id }, body }),
    onSuccess: async (updated) => {
      queryClient.setQueryData(queryKeys.printer(tenantId, printer.id), updated);
      await refresh();
      const readiness = printerReadiness(updated);
      toast.success(`${updated.name} is linked.`, { description: readiness.group === 'ready' ? 'It is taking orders.' : readiness.detail });
      onDone();
    },
    onError: (error) => toast.error(errorText(error, savePrinterError)),
  });

  const save = () => {
    if (!connector || !choice || choice.kind === 'later') return;
    link.mutate(
      choice.kind === 'device'
        ? { agentId: connector.id, ippUri: choice.device.uri, deviceUuid: choice.device.deviceUuid }
        : { agentId: connector.id, ippUri: choice.uri, deviceUuid: null },
    );
  };

  if (agents.isError) return <ErrorAlert error={agents.error} onRetry={() => void agents.refetch()} />;
  if (!agents.data) return <LoaderCircleIcon className="text-muted-foreground mx-auto size-6 animate-spin" aria-label="Loading" />;

  return (
    <>
      <LocationConnector location={printer.location} connector={connector} now={now} explain afterPairing="continue" />
      {mode && connector ? (
        <PrinterFinder
          key={connector.id}
          connector={connector}
          now={now}
          modes={LINK_MODES}
          mode={mode}
          onModeChange={setChosenMode}
          onChoice={onChoice}
          alsoPickable={printer.id}
          savedUri={printer.ippUri}
        />
      ) : null}
      <DialogFooter>
        {printer.ippUri ? (
          <Button type="button" variant="ghost" className="text-destructive sm:mr-auto" onClick={() => setUnlinking(true)} disabled={link.isPending}>
            <UnlinkIcon aria-hidden />
            Unlink…
          </Button>
        ) : null}
        <Button type="button" variant="ghost" onClick={onDone} disabled={link.isPending}>
          Cancel
        </Button>
        <Button type="button" disabled={!choice || link.isPending} onClick={save}>
          {link.isPending ? 'Saving…' : choice?.kind === 'address' ? 'Save without checking' : 'Link printer'}
        </Button>
      </DialogFooter>
      <UnlinkPrinterDialog printer={printer} open={unlinking} onOpenChange={setUnlinking} onUnlinked={onDone} />
    </>
  );
}

/**
 * Unlink a printer from the real printer (D-134): it keeps its QR sticker and prices, and takes no orders until it
 * is linked again. From its page and from the dialog that changes where it prints.
 */
export function UnlinkPrinterDialog({
  printer,
  open,
  onOpenChange,
  onUnlinked,
}: {
  printer: PrinterResponse;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUnlinked?: () => void;
}) {
  const { tenantId } = useShop();
  const api = useApi();
  const queryClient = useQueryClient();
  const refresh = useRefreshPrinters(tenantId);
  const unlink = useMutation({
    mutationFn: () => api('updatePrinter', { params: { tenantId, printerId: printer.id }, body: { ippUri: null } }),
    onSuccess: async (updated) => {
      queryClient.setQueryData(queryKeys.printer(tenantId, printer.id), updated);
      await refresh();
      toast.success(`${updated.name} is unlinked.`, { description: "It doesn't take orders until you link it again." });
      onUnlinked?.();
    },
    onError: (error) => toast.error(errorText(error, savePrinterError)),
  });

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Unlink ${printer.name}?`}
      description="It stops taking orders until you link it again. Its QR sticker and prices stay."
      confirmLabel="Unlink"
      destructive
      onConfirm={() => unlink.mutateAsync()}
    />
  );
}
