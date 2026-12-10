'use client';

import type { DiscoveredPrinterResponse, PrinterResponse } from '@selfprint/api-contract';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LoaderCircleIcon } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { ErrorAlert } from '@/components/app/error-alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useApi } from '@/lib/api/api-provider';
import { errorText } from '@/lib/api/error-messages';
import { queryKeys } from '@/lib/api/query-keys';
import { useNow } from '@/lib/use-now';
import { connectorState, locationConnector } from '../connectors/connector-rules';
import { useAgents } from '../connectors/use-agents';
import { useShop } from '../shops/shop-context';
import { ConnectorNotReady, DevicePicker } from './device-picker';
import { printerReadiness, savePrinterError } from './printer-rules';
import { useRefreshPrinters } from './use-printers';

/**
 * Link a printer to a device on its location's network (D-134): the location's connector searches, the shop picks
 * the device, and one PATCH sets the connector, the address and the device's uuid. The API checks the location
 * (AGENT_IN_OTHER_LOCATION) and that no other printer has the device (DEVICE_ALREADY_LINKED).
 */
export function LinkPrinterDialog({ printer, open, onOpenChange }: { printer: PrinterResponse; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[600px]">
        <DialogHeader>
          <DialogTitle>Link {printer.name}</DialogTitle>
          <DialogDescription>Pick the printer on the shop&apos;s network that should print its orders.</DialogDescription>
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
  const agents = useAgents(tenantId);
  const now = useNow(30_000);
  const [picked, setPicked] = useState<DiscoveredPrinterResponse | null>(null);
  const connector = agents.data ? locationConnector(agents.data, printer.location.id, now) : null;
  const online = connector !== null && connectorState(connector, now).kind === 'online';

  const link = useMutation({
    mutationFn: ({ agentId, device }: { agentId: string; device: DiscoveredPrinterResponse }) =>
      api('updatePrinter', { params: { tenantId, printerId: printer.id }, body: { agentId, ippUri: device.uri, deviceUuid: device.deviceUuid } }),
    onSuccess: async (updated) => {
      queryClient.setQueryData(queryKeys.printer(tenantId, printer.id), updated);
      await refresh();
      const readiness = printerReadiness(updated);
      toast.success(`${updated.name} is linked.`, { description: readiness.group === 'ready' ? 'It is taking orders.' : readiness.detail });
      onDone();
    },
    onError: (error) => toast.error(errorText(error, savePrinterError)),
  });

  if (agents.isError) return <ErrorAlert error={agents.error} onRetry={() => void agents.refetch()} />;
  if (!agents.data) return <LoaderCircleIcon className="text-muted-foreground mx-auto size-6 animate-spin" aria-label="Loading" />;

  return (
    <>
      {online ? (
        <DevicePicker agent={connector} picked={picked} onPick={setPicked} alsoPickable={printer.id} />
      ) : (
        <ConnectorNotReady connector={connector} now={now} />
      )}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone} disabled={link.isPending}>
          Cancel
        </Button>
        <Button
          type="button"
          disabled={!online || !picked || link.isPending}
          onClick={() => connector && picked && link.mutate({ agentId: connector.id, device: picked })}
        >
          {link.isPending ? 'Linking…' : 'Link printer'}
        </Button>
      </DialogFooter>
    </>
  );
}
