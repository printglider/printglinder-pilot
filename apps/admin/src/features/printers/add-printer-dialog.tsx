'use client';

import type { AgentResponse, DiscoveredPrinterResponse, PrinterCreateBody, PrinterResponse } from '@selfprint/api-contract';
import { useMutation } from '@tanstack/react-query';
import { LoaderCircleIcon } from 'lucide-react';
import { useId, useState } from 'react';
import { toast } from 'sonner';
import { ErrorAlert } from '@/components/app/error-alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useApi } from '@/lib/api/api-provider';
import { errorText } from '@/lib/api/error-messages';
import { VENDOR_OPTIONS } from '@/lib/labels';
import { useNow } from '@/lib/use-now';
import { connectorState, locationConnector } from '../connectors/connector-rules';
import { useAgents } from '../connectors/use-agents';
import { useLocations } from '../settings/use-locations';
import { useShop } from '../shops/shop-context';
import { ConnectorNotReady, DevicePicker } from './device-picker';
import { NAME_MAX, printerFromDevice, savePrinterError, suggestedPrinterName } from './printer-rules';
import { useRefreshPrinters } from './use-printers';

/**
 * Add a printer the way a shop thinks of it (D-131, D-134): the location's connector looks for printers on its
 * network, the shop picks one and names it, and the printer is created already linked, in one request. Without
 * a connector online it can still be added unlinked, and linked later from a search.
 */
export function AddPrinterDialog({
  open,
  onOpenChange,
  defaultLocationId,
  onAdded,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultLocationId?: string;
  onAdded: (printer: PrinterResponse) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[600px]">
        <DialogHeader>
          <DialogTitle>Add a printer</DialogTitle>
          <DialogDescription>The connector looks for printers on its network. Pick one and give it a name customers will see.</DialogDescription>
        </DialogHeader>
        {open ? (
          <AddPrinterBody
            {...(defaultLocationId ? { defaultLocationId } : {})}
            onAdded={(printer) => {
              onOpenChange(false);
              onAdded(printer);
            }}
            onCancel={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function AddPrinterBody({ defaultLocationId, onAdded, onCancel }: { defaultLocationId?: string; onAdded: (printer: PrinterResponse) => void; onCancel: () => void }) {
  const { tenantId } = useShop();
  const api = useApi();
  const refresh = useRefreshPrinters(tenantId);
  const locations = useLocations(tenantId);
  const agents = useAgents(tenantId);
  const now = useNow(30_000);
  const [chosenLocation, setChosenLocation] = useState<string | null>(defaultLocationId ?? null);
  const [manual, setManual] = useState(false);
  const locationId = chosenLocation ?? locations.data?.[0]?.id ?? '';
  const connector = agents.data ? locationConnector(agents.data, locationId, now) : null;
  const online = connector !== null && connectorState(connector, now).kind === 'online';

  const create = useMutation({
    mutationFn: (body: PrinterCreateBody) => api('createPrinter', { params: { tenantId }, body }),
    onSuccess: async (printer) => {
      await refresh();
      onAdded(printer);
    },
    onError: (error) => toast.error(errorText(error, savePrinterError)),
  });

  if (locations.isError) return <ErrorAlert error={locations.error} onRetry={() => void locations.refetch()} />;
  if (!locations.data || !agents.data) return <LoaderCircleIcon className="text-muted-foreground mx-auto size-6 animate-spin" aria-label="Loading" />;
  if (locations.data.length === 0) {
    return <p className="text-muted-foreground">Add a location first: every printer belongs to one.</p>;
  }

  return (
    <div className="grid gap-5">
      <div className="grid gap-2">
        <Label htmlFor="add-printer-location">Location</Label>
        <Select value={locationId} onValueChange={setChosenLocation} disabled={create.isPending}>
          <SelectTrigger id="add-printer-location" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {locations.data.map((location) => {
              const served = locationConnector(agents.data, location.id, now);
              return (
                <SelectItem key={location.id} value={location.id}>
                  {location.name}
                  {served ? `, on ${served.name}` : ', no connector yet'}
                </SelectItem>
              );
            })}
          </SelectContent>
        </Select>
      </div>
      {manual || !online ? (
        <>
          {!manual ? <NoSearchNote connector={connector} now={now} onManual={() => setManual(true)} /> : null}
          {manual ? (
            <ManualForm
              pending={create.isPending}
              onCancel={onCancel}
              onSearchInstead={online ? () => setManual(false) : undefined}
              onSubmit={(fields) => create.mutate({ ...fields, locationId, enabled: true })}
            />
          ) : (
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={onCancel}>
                Cancel
              </Button>
            </DialogFooter>
          )}
        </>
      ) : (
        <FindAndPick
          key={connector.id}
          agent={connector}
          pending={create.isPending}
          onCancel={onCancel}
          onManual={() => setManual(true)}
          onSubmit={(device, name) =>
            create.mutate({ ...printerFromDevice(device, { name, locationId, agentId: connector.id }), enabled: true })
          }
        />
      )}
    </div>
  );
}

/** No search at this location: why, and adding it unlinked. */
function NoSearchNote({ connector, now, onManual }: { connector: AgentResponse | null; now: number; onManual: () => void }) {
  return (
    <div className="grid gap-3">
      <ConnectorNotReady connector={connector} now={now} />
      <p className="text-muted-foreground text-sm">
        You can also{' '}
        <button type="button" onClick={onManual} className="text-primary font-semibold underline-offset-4 hover:underline">
          add it now without linking
        </button>{' '}
        and link it later from its page.
      </p>
    </div>
  );
}

function FindAndPick({
  agent,
  pending,
  onCancel,
  onManual,
  onSubmit,
}: {
  agent: AgentResponse;
  pending: boolean;
  onCancel: () => void;
  onManual: () => void;
  onSubmit: (device: DiscoveredPrinterResponse, name: string) => void;
}) {
  const [picked, setPicked] = useState<DiscoveredPrinterResponse | null>(null);
  const [name, setName] = useState('');
  const nameId = useId();
  const nameOk = name.trim().length > 0 && name.trim().length <= NAME_MAX;

  return (
    <>
      <DevicePicker
        agent={agent}
        picked={picked}
        onPick={(device) => {
          setPicked(device);
          setName(device ? suggestedPrinterName(device) : '');
        }}
        aside={
          <button type="button" onClick={onManual} className="text-primary text-sm font-semibold underline-offset-4 hover:underline">
            Add it without linking
          </button>
        }
      />
      {picked ? (
        <div className="grid gap-2">
          <Label htmlFor={nameId}>Name customers will see</Label>
          <Input id={nameId} value={name} onChange={(event) => setName(event.target.value)} maxLength={NAME_MAX} autoComplete="off" />
          <p className="text-muted-foreground text-[13px]">It starts without prices, so customers can&apos;t order from it until you add them.</p>
        </div>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <Button type="button" disabled={!picked || !nameOk || pending} onClick={() => picked && onSubmit(picked, name.trim())}>
          {pending ? 'Adding…' : 'Add printer'}
        </Button>
      </DialogFooter>
    </>
  );
}

/** A printer without a device yet (D-131): its name, brand and model. It is linked later, from a search. */
function ManualForm({
  pending,
  onCancel,
  onSearchInstead,
  onSubmit,
}: {
  pending: boolean;
  onCancel: () => void;
  onSearchInstead: (() => void) | undefined;
  onSubmit: (fields: Pick<PrinterCreateBody, 'name' | 'vendor' | 'model'>) => void;
}) {
  const [name, setName] = useState('');
  const [vendor, setVendor] = useState<PrinterCreateBody['vendor']>('OTHER');
  const [model, setModel] = useState('');
  const ids = { name: useId(), vendor: useId(), model: useId() };
  const nameOk = name.trim().length > 0 && name.trim().length <= NAME_MAX;
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (nameOk) onSubmit({ name: name.trim(), vendor, model: model.trim() === '' ? null : model.trim() });
      }}
    >
      <div className="grid gap-2">
        <Label htmlFor={ids.name}>Name customers will see</Label>
        <Input id={ids.name} value={name} onChange={(event) => setName(event.target.value)} maxLength={NAME_MAX} placeholder="e.g. Front desk" autoComplete="off" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor={ids.vendor}>Brand</Label>
          <Select value={vendor} onValueChange={(value) => setVendor(value as PrinterCreateBody['vendor'])}>
            <SelectTrigger id={ids.vendor} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {VENDOR_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-2">
          <Label htmlFor={ids.model}>Model</Label>
          <Input id={ids.model} value={model} onChange={(event) => setModel(event.target.value)} maxLength={NAME_MAX} placeholder="Optional" autoComplete="off" />
        </div>
      </div>
      <p className="text-muted-foreground text-[13px]">
        It starts unlinked and without prices: customers can&apos;t order from it until it is linked to a printer and has prices.
      </p>
      <DialogFooter>
        {onSearchInstead ? (
          <Button type="button" variant="ghost" className="sm:mr-auto" onClick={onSearchInstead}>
            Find it on the network instead
          </Button>
        ) : null}
        <Button type="button" variant="ghost" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={!nameOk || pending}>
          {pending ? 'Adding…' : 'Add printer'}
        </Button>
      </DialogFooter>
    </form>
  );
}
