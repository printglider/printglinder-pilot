'use client';

import type { PrinterCreateBody, PrinterResponse } from '@selfprint/api-contract';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LoaderCircleIcon, MapPinPlusIcon } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { ErrorAlert } from '@/components/app/error-alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useApi } from '@/lib/api/api-provider';
import { errorText } from '@/lib/api/error-messages';
import { queryKeys } from '@/lib/api/query-keys';
import { VENDOR_OPTIONS } from '@/lib/labels';
import { useNow } from '@/lib/use-now';
import { connectorState, locationConnector } from '../connectors/connector-rules';
import { LocationConnector } from '../connectors/location-connector';
import { useAgents } from '../connectors/use-agents';
import { LocationDialog } from '../locations/location-dialog';
import { useLocations } from '../locations/use-locations';
import { useShop } from '../shops/shop-context';
import { activeFinderMode, FINDER_MODES, type FinderMode } from './find-printer-rules';
import { PrinterFinder, useFinderChoice, type FinderChoice } from './printer-finder';
import { PrinterNextSteps } from './printer-next-steps';
import { NAME_MAX, printerFromDevice, savePrinterError, suggestedPrinterName, typedPrinter } from './printer-rules';
import { useRefreshPrinters } from './use-printers';

/**
 * Add a printer with nothing left loose (D-131, D-134, D-153): its location (or a new one, from here), the
 * location's connector (set up and paired from here), the real printer that prints its orders, found one of four
 * ways, and the name customers see. It is created in one request, linked when it can be. Then the same dialog
 * lists what it still needs: prices, a test page and its QR sticker.
 */
export function AddPrinterDialog({ open, onOpenChange, defaultLocationId }: { open: boolean; onOpenChange: (open: boolean) => void; defaultLocationId?: string }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[640px]">
        {open ? <AddPrinterFlow {...(defaultLocationId ? { defaultLocationId } : {})} onClose={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

/** The dialog's two moments: adding, then what's next. Rendered only while open, so a new one starts empty. */
function AddPrinterFlow({ defaultLocationId, onClose }: { defaultLocationId?: string; onClose: () => void }) {
  const [added, setAdded] = useState<PrinterResponse | null>(null);
  return (
    <>
      <DialogHeader>
        <DialogTitle>{added ? `${added.name} is added` : 'Add a printer'}</DialogTitle>
        <DialogDescription>
          {added ? 'Finish these steps and it takes orders.' : 'Say where it is and which printer at the shop prints its orders.'}
        </DialogDescription>
      </DialogHeader>
      {added ? (
        <PrinterNextSteps printer={added} onDone={onClose} />
      ) : (
        <AddPrinterBody {...(defaultLocationId ? { defaultLocationId } : {})} onAdded={setAdded} onCancel={onClose} />
      )}
    </>
  );
}

const SUBMIT_LABEL: Record<FinderChoice['kind'], string> = { device: 'Add printer', address: 'Add without checking', later: 'Add printer' };

function AddPrinterBody({ defaultLocationId, onAdded, onCancel }: { defaultLocationId?: string; onAdded: (printer: PrinterResponse) => void; onCancel: () => void }) {
  const { tenantId } = useShop();
  const api = useApi();
  const queryClient = useQueryClient();
  const refresh = useRefreshPrinters(tenantId);
  const locations = useLocations(tenantId);
  // Every few seconds while open: a PC turned on, or a connector just paired, opens the search without a reload.
  const agents = useAgents(tenantId, 5_000);
  const now = useNow(30_000);
  const ids = { location: useId(), name: useId(), vendor: useId(), model: useId() };
  const [chosenLocation, setChosenLocation] = useState<string | null>(defaultLocationId ?? null);
  const [addingLocation, setAddingLocation] = useState(false);
  const [chosenMode, setChosenMode] = useState<FinderMode | null>(null);
  const [typedName, setTypedName] = useState<string | null>(null);
  const [vendor, setVendor] = useState<PrinterCreateBody['vendor']>('OTHER');
  const [model, setModel] = useState('');

  const location = locations.data?.find((item) => item.id === chosenLocation) ?? locations.data?.[0] ?? null;
  const connector = agents.data && location ? locationConnector(agents.data, location.id, now) : null;
  const state = connector ? connectorState(connector, now) : null;
  const mode = activeFinderMode(chosenMode, FINDER_MODES, connector && state ? { name: connector.name, kind: state.kind } : null);
  const finder = useFinderChoice(mode, connector?.id ?? null);
  const choice = finder.choice;
  // What the shop typed or, until then, the name of the printer it picked: another pick or location changes it.
  const name = typedName ?? (choice?.kind === 'device' ? suggestedPrinterName(choice.device) : '');
  const trimmed = name.trim();
  const nameOk = trimmed.length > 0 && trimmed.length <= NAME_MAX;
  // Brand and model only for a printer typed by hand: one that answered brings its own (printerFromDevice).
  const typedDetails = (mode === 'address' || mode === 'later') && choice?.kind !== 'device';

  const create = useMutation({
    mutationFn: (body: PrinterCreateBody) => api('createPrinter', { params: { tenantId }, body }),
    onSuccess: async (printer) => {
      queryClient.setQueryData(queryKeys.printer(tenantId, printer.id), printer);
      await refresh();
      onAdded(printer);
    },
    onError: (error) => toast.error(errorText(error, savePrinterError)),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!location || !choice || !nameOk || create.isPending) return;
    if (choice.kind === 'device') {
      if (!connector) return;
      create.mutate({ ...printerFromDevice(choice.device, { name: trimmed, locationId: location.id, agentId: connector.id }), enabled: true });
      return;
    }
    const link = choice.kind === 'address' && connector ? { agentId: connector.id, uri: choice.uri } : null;
    create.mutate({ ...typedPrinter({ name, vendor, model, locationId: location.id }, link), enabled: true });
  };

  if (locations.isError) return <ErrorAlert error={locations.error} onRetry={() => void locations.refetch()} />;
  if (agents.isError) return <ErrorAlert error={agents.error} onRetry={() => void agents.refetch()} />;
  if (!locations.data || !agents.data) return <LoaderCircleIcon className="text-muted-foreground mx-auto size-6 animate-spin" aria-label="Loading" />;

  const newLocation = (
    <LocationDialog
      open={addingLocation}
      onOpenChange={setAddingLocation}
      onSaved={(saved) => {
        setChosenLocation(saved.id);
        finder.onChoice(null);
      }}
    />
  );

  if (!location) {
    return (
      <>
        <div className="grid justify-items-start gap-3">
          <p className="text-muted-foreground">
            Every printer belongs to a location, like a store or a library branch. Add the first one: its address sets the sales tax and its time
            zone.
          </p>
          <Button onClick={() => setAddingLocation(true)}>
            <MapPinPlusIcon aria-hidden />
            Add location
          </Button>
        </div>
        {newLocation}
      </>
    );
  }

  return (
    <>
      <div className="grid gap-2">
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor={ids.location}>Location</Label>
          <Button type="button" variant="ghost" size="sm" className="-my-1.5" onClick={() => setAddingLocation(true)} disabled={create.isPending}>
            <MapPinPlusIcon aria-hidden />
            New location
          </Button>
        </div>
        <Select value={location.id} onValueChange={setChosenLocation} disabled={create.isPending}>
          <SelectTrigger id={ids.location} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {locations.data.map((item) => {
              const served = locationConnector(agents.data, item.id, now);
              return (
                <SelectItem key={item.id} value={item.id}>
                  {item.name}
                  {served ? `, on ${served.name}` : ', no connector yet'}
                </SelectItem>
              );
            })}
          </SelectContent>
        </Select>
      </div>

      <LocationConnector key={location.id} location={location} connector={connector} now={now} explain afterPairing="continue" />

      {mode ? (
        <PrinterFinder
          // Another location or connector starts the finder afresh; never the same key as LocationConnector above.
          key={`${location.id}/${connector?.id ?? 'none'}`}
          connector={connector}
          now={now}
          modes={FINDER_MODES}
          mode={mode}
          onModeChange={setChosenMode}
          onChoice={finder.onChoice}
        />
      ) : null}

      <form onSubmit={submit} className="grid gap-4">
        <div className="grid gap-2">
          <Label htmlFor={ids.name}>Name customers will see</Label>
          <Input
            id={ids.name}
            value={name}
            onChange={(event) => setTypedName(event.target.value)}
            maxLength={NAME_MAX}
            placeholder="e.g. Front desk"
            autoComplete="off"
          />
        </div>
        {typedDetails ? (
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
        ) : null}
        <p className="text-muted-foreground text-[13px]">
          {mode === 'later'
            ? "It takes no orders until it's linked to the printer at the shop and has prices. The next step shows how."
            : 'It starts without prices: the next step adds them, then a test page and its QR sticker.'}
        </p>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onCancel} disabled={create.isPending}>
            Cancel
          </Button>
          <Button type="submit" disabled={!choice || !nameOk || create.isPending}>
            {create.isPending ? 'Adding…' : SUBMIT_LABEL[choice?.kind ?? 'device']}
          </Button>
        </DialogFooter>
      </form>
      {newLocation}
    </>
  );
}
