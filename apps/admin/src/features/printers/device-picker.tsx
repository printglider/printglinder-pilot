'use client';

import type { AgentResponse, DiscoveredPrinterResponse } from '@selfprint/api-contract';
import { LoaderCircleIcon, SearchIcon, TriangleAlertIcon } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { PrinterGlyph, printerShape } from '@/components/art/glyphs';
import { Button } from '@/components/ui/button';
import { countOf } from '@/lib/format';
import { connectorPath, connectorsPath } from '@/lib/routes';
import { cn } from '@/lib/utils';
import { canLinkDevice, connectorState } from '../connectors/connector-rules';
import { DiscoveredDevice, DiscoveredDeviceFeatures } from '../connectors/discovered-device';
import { useDiscovery, useStartDiscovery } from '../connectors/use-discovery';
import { useShop } from '../shops/shop-context';
import { vendorFromDevice } from './printer-rules';

/**
 * The search for printers on a connector's network and the list of what it found (D-131, D-132), to pick one:
 * used to add a printer and to link one. A device another printer has, or one that can't print PDF, is shown but
 * can't be picked (D-144); `alsoPickable` lets the printer being linked pick its own device again.
 * Everything a device says comes from the LAN: it is only ever rendered as text.
 */
export function DevicePicker({
  agent,
  picked,
  onPick,
  alsoPickable,
  aside,
}: {
  agent: AgentResponse;
  picked: DiscoveredPrinterResponse | null;
  onPick: (device: DiscoveredPrinterResponse | null) => void;
  /** A printer whose device stays pickable: the one being linked. */
  alsoPickable?: string;
  /** Beside the search button: another way to go on. */
  aside?: ReactNode;
}) {
  const { tenantId } = useShop();
  const discovery = useDiscovery(tenantId, agent.id);
  const start = useStartDiscovery(tenantId, agent.id);
  const search = discovery.data;
  const searching = start.isPending || search?.status === 'PENDING';
  const pickable = (device: DiscoveredPrinterResponse) =>
    canLinkDevice(device) || (alsoPickable !== undefined && device.linkedPrinter?.id === alsoPickable && device.acceptsPdf !== false);

  return (
    <div className="grid gap-3">
      {searching ? (
        <p role="status" className="text-ink-soft flex items-center gap-2.5 text-sm">
          <LoaderCircleIcon className="text-primary size-4 animate-spin" aria-hidden />
          {agent.name} is looking for printers on its network…
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              onPick(null);
              start.mutate([]);
            }}
          >
            <SearchIcon aria-hidden />
            {search ? 'Search again' : 'Find printers'}
          </Button>
          {aside}
        </div>
      )}
      {search?.status === 'EXPIRED' && !searching ? (
        <p className="text-warning-foreground text-sm">{agent.name} didn&apos;t answer in time. Check that the shop&apos;s PC is on, then search again.</p>
      ) : null}
      {search?.status === 'DONE' && !searching ? (
        search.printers.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            No printers answered on {agent.name}&apos;s network. Check that the printer is on and on the same network as the PC.
          </p>
        ) : (
          <fieldset className="grid gap-2">
            <legend className="mb-2 text-[13px] font-semibold">{countOf(search.printers.length, 'printer found', 'printers found')}</legend>
            <div className="grid max-h-72 gap-1 overflow-y-auto">
              {search.printers.map((device) => (
                <FoundOption key={device.uri} device={device} pickable={pickable(device)} checked={device.uri === picked?.uri} onPick={() => onPick(device)} />
              ))}
            </div>
          </fieldset>
        )
      ) : null}
    </div>
  );
}

/** One device found, as a radio choice; when it can't be picked, why. */
function FoundOption({ device, pickable, checked, onPick }: { device: DiscoveredPrinterResponse; pickable: boolean; checked: boolean; onPick: () => void }) {
  const why = pickable
    ? null
    : device.acceptsPdf === false
      ? "It can't print PDF files, so it can't print orders."
      : device.linkedPrinter
        ? `Already added as ${device.linkedPrinter.name}.`
        : null;
  return (
    <label
      className={cn(
        'flex items-start gap-3 rounded-lg px-3 py-3 transition-colors',
        pickable ? 'hover:bg-accent has-[:checked]:bg-primary-soft cursor-pointer' : 'opacity-60',
        'has-[:focus-visible]:ring-ring/50 has-[:focus-visible]:ring-[3px]',
      )}
    >
      <input type="radio" name="found-printer" className="sr-only" checked={checked} disabled={!pickable} onChange={onPick} />
      <PrinterGlyph tone="idle" shape={printerShape(vendorFromDevice(device.makeAndModel))} />
      <span className="grid min-w-0 flex-1 gap-1.5">
        <DiscoveredDevice device={device} />
        <DiscoveredDeviceFeatures device={device} />
        {why ? <span className="text-muted-foreground text-[13px]">{why}</span> : null}
      </span>
      <span
        aria-hidden
        className={cn('mt-1 size-4 shrink-0 rounded-full border-2', checked ? 'border-primary border-[5px]' : 'border-input', !pickable && 'invisible')}
      />
    </label>
  );
}

/** Why there is no search at a location, and the way forward: set up a connector, pair it, or turn its PC on. */
export function ConnectorNotReady({ connector, now }: { connector: AgentResponse | null; now: number }) {
  const { tenantId } = useShop();
  const kind = connector ? connectorState(connector, now).kind : null;
  return (
    <p className="text-warning-foreground flex items-start gap-2 text-sm">
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>
        {connector === null ? (
          <>
            There&apos;s no connector at this location yet, so nothing can look for printers there.{' '}
            <Link href={connectorsPath(tenantId)} className="font-semibold underline underline-offset-4">
              Set one up
            </Link>
          </>
        ) : kind === 'offline' ? (
          <>{connector.name} is offline, so it can&apos;t look for printers. Turn on the shop&apos;s PC and try again.</>
        ) : (
          <>
            {connector.name} isn&apos;t paired yet, so it can&apos;t look for printers.{' '}
            <Link href={connectorPath(tenantId, connector.id)} className="font-semibold underline underline-offset-4">
              Pair it first
            </Link>
          </>
        )}
      </span>
    </p>
  );
}
