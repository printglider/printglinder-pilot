'use client';

import type { AgentResponse, LocationResponse, PrinterResponse } from '@selfprint/api-contract';
import { COLOR_MODES } from '@selfprint/domain';
import {
  ArrowUpRightIcon,
  EllipsisIcon,
  MapPinIcon,
  MapPinPlusIcon,
  PlusIcon,
  PowerIcon,
  PrinterIcon,
  QrCodeIcon,
  SearchIcon,
  TagIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { ErrorAlert } from '@/components/app/error-alert';
import { PageSkeleton } from '@/components/app/loading';
import { OwnerOnly } from '@/components/app/owner-only';
import { PageHeader } from '@/components/app/page-header';
import { StatusDot, StatusText } from '@/components/app/status-dot';
import { InkMark, PrinterGlyph, printerShape } from '@/components/art/glyphs';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { countOf, formatCents } from '@/lib/format';
import { COLOR_MODE_SHORT_LABEL } from '@/lib/labels';
import { connectorPath, connectorsPath, printerPath } from '@/lib/routes';
import { useNow } from '@/lib/use-now';
import { cn } from '@/lib/utils';
import { connectorState, emptyLocationHint, locationConnector } from '../connectors/connector-rules';
import { useAgents } from '../connectors/use-agents';
import { DeleteLocationDialog, LocationDialog } from '../settings/location-dialog';
import { locationLine } from '../settings/location-text';
import { useLocations } from '../settings/use-locations';
import { useCanManage, useShop } from '../shops/shop-context';
import { AddPrinterDialog } from './add-printer-dialog';
import { PricesDialog } from './prices-dialog';
import { PrinterPowerSwitch, usePrinterPower } from './printer-power';
import {
  matchesPrinterFilter,
  printerFilterCounts,
  printerModelText,
  printerReadiness,
  priceSummary,
  type PrinterFilter,
} from './printer-rules';
import { QrStickerDialog } from './qr-sticker';
import { TestPageDialog } from './test-page-dialog';
import { usePrinters } from './use-printers';

const FILTERS: readonly { value: PrinterFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'ready', label: 'Ready' },
  { value: 'look', label: 'Needs a look' },
  { value: 'off', label: 'Off' },
];

/**
 * Locations & printers: one flat section per location, with its address, its connector and a table of its
 * printers. Each row turns its printer on and off and opens its test page, QR sticker and prices in place; the
 * printer's page has the rest. Adding and editing happen in dialogs, without leaving the list.
 */
export function PrintersPage() {
  const { tenantId } = useShop();
  const printers = usePrinters(tenantId);
  const locations = useLocations(tenantId);
  const agents = useAgents(tenantId);
  const now = useNow(30_000);
  const [filter, setFilter] = useState<PrinterFilter>('all');
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState<{ locationId?: string } | null>(null);
  const [editing, setEditing] = useState<LocationResponse | 'new' | null>(null);
  const [deleting, setDeleting] = useState<LocationResponse | null>(null);
  const [pricing, setPricing] = useState<PrinterResponse | null>(null);

  const allPrinters = printers.data ?? [];
  const allLocations = locations.data ?? [];
  const counts = printerFilterCounts(allPrinters);
  const narrowed = filter !== 'all' || search.trim() !== '';
  const groups = allLocations
    .map((location) => ({
      location,
      printers: allPrinters.filter((printer) => printer.location.id === location.id && matchesPrinterFilter(printer, filter, search)),
    }))
    .filter((group) => !narrowed || group.printers.length > 0);

  const onAdded = (printer: PrinterResponse) => {
    const readiness = printerReadiness(printer);
    toast.success(`${printer.name} added.`, {
      description: readiness.group === 'ready' ? 'It is taking orders.' : readiness.detail,
      ...(printer.prices.length === 0 ? { action: { label: 'Add prices', onClick: () => setPricing(printer) } } : {}),
    });
  };

  return (
    <>
      <PageHeader
        title="Locations & printers"
        description={
          printers.data && locations.data
            ? `${countOf(allPrinters.length, 'printer', 'printers')} in ${countOf(allLocations.length, 'location', 'locations')}.`
            : 'Your shop’s places, the printers in each one and the connector that sends them orders.'
        }
        actions={
          <OwnerOnly>
            {(allowed) => (
              <>
                <Button variant="outline" disabled={!allowed} onClick={() => setEditing('new')}>
                  <MapPinPlusIcon aria-hidden />
                  Add location
                </Button>
                <Button disabled={!allowed || allLocations.length === 0} onClick={() => setAdding({})}>
                  <PlusIcon aria-hidden />
                  Add printer
                </Button>
              </>
            )}
          </OwnerOnly>
        }
      />

      {printers.isError ? <ErrorAlert error={printers.error} onRetry={() => void printers.refetch()} /> : null}
      {locations.isError ? <ErrorAlert error={locations.error} onRetry={() => void locations.refetch()} /> : null}
      {printers.isPending || locations.isPending ? <PageSkeleton rows={2} /> : null}

      {printers.data && locations.data ? (
        allLocations.length === 0 ? (
          <NoLocations onAdd={() => setEditing('new')} />
        ) : (
          <>
            <div className="border-border flex flex-wrap items-end justify-between gap-x-6 gap-y-3 border-b">
              <div role="group" aria-label="Show printers" className="-mb-px flex flex-wrap">
                {FILTERS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={filter === option.value}
                    onClick={() => setFilter(option.value)}
                    className={cn(
                      'flex h-11 items-center gap-2 border-b-2 px-3 text-sm font-semibold transition-colors',
                      filter === option.value ? 'border-primary text-foreground' : 'text-muted-foreground hover:text-foreground border-transparent',
                    )}
                  >
                    {option.label}
                    <span
                      className={cn(
                        'min-w-6 rounded-full px-1.5 text-center text-xs tabular-nums',
                        filter === option.value ? 'bg-primary-soft text-primary-strong' : 'bg-secondary',
                      )}
                    >
                      {counts[option.value]}
                    </span>
                  </button>
                ))}
              </div>
              <label className="relative mb-2 w-full sm:w-64">
                <span className="sr-only">Search printers</span>
                <SearchIcon className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" aria-hidden />
                <Input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search printers" className="pl-8" />
              </label>
            </div>

            {groups.length === 0 ? (
              <p className="text-muted-foreground flex flex-wrap items-center gap-3 py-6">
                No printers match.
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setFilter('all');
                    setSearch('');
                  }}
                >
                  Show all printers
                </Button>
              </p>
            ) : (
              <div className="grid gap-12">
                {groups.map(({ location, printers: list }) => (
                  <LocationSection
                    key={location.id}
                    location={location}
                    printers={list}
                    agents={agents.data ?? []}
                    now={now}
                    onEdit={() => setEditing(location)}
                    onAddPrinter={() => setAdding({ locationId: location.id })}
                  />
                ))}
              </div>
            )}
          </>
        )
      ) : null}

      <AddPrinterDialog
        open={adding !== null}
        onOpenChange={(open) => !open && setAdding(null)}
        {...(adding?.locationId ? { defaultLocationId: adding.locationId } : {})}
        onAdded={onAdded}
      />
      <LocationDialog
        {...(editing && editing !== 'new' ? { location: editing, onDelete: () => setDeleting(editing) } : {})}
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
      />
      {deleting ? <DeleteLocationDialog location={deleting} open onOpenChange={(open) => !open && setDeleting(null)} /> : null}
      {pricing ? <PricesDialog printer={pricing} open onOpenChange={(open) => !open && setPricing(null)} /> : null}
    </>
  );
}

function NoLocations({ onAdd }: { onAdd: () => void }) {
  return (
    <div className="border-hairline grid justify-items-start gap-3 border-y py-10">
      <span className="bg-primary-soft text-primary-strong grid size-11 place-items-center rounded-full">
        <MapPinIcon className="size-5" aria-hidden />
      </span>
      <h2 className="text-lg font-semibold">Add your first location</h2>
      <p className="text-muted-foreground max-w-xl">
        A location is a place with printers, like a store or a library branch. Its address sets the sales tax and its time zone.
      </p>
      <OwnerOnly>
        {(allowed) => (
          <Button disabled={!allowed} onClick={onAdd}>
            <MapPinPlusIcon aria-hidden />
            Add location
          </Button>
        )}
      </OwnerOnly>
    </div>
  );
}

function LocationSection({
  location,
  printers,
  agents,
  now,
  onEdit,
  onAddPrinter,
}: {
  location: LocationResponse;
  printers: readonly PrinterResponse[];
  agents: readonly AgentResponse[];
  now: number;
  onEdit: () => void;
  onAddPrinter: () => void;
}) {
  const connector = locationConnector(agents, location.id, now);
  const headingId = `location-${location.id}`;
  return (
    <section aria-labelledby={headingId} className="grid gap-3">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="bg-primary-soft text-primary-strong mt-0.5 grid size-9 shrink-0 place-items-center rounded-full">
            <MapPinIcon className="size-4" aria-hidden />
          </span>
          <div className="grid min-w-0 gap-0.5">
            <h2 id={headingId} className="text-lg font-semibold">
              {location.name}
            </h2>
            <p className="text-muted-foreground text-[13px]">{locationLine(location)}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <LocationConnector connector={connector} now={now} />
          <OwnerOnly>
            {(allowed) => (
              <span className="flex gap-2">
                <Button variant="ghost" size="sm" disabled={!allowed} onClick={onEdit}>
                  Edit location
                </Button>
                <Button variant="outline" size="sm" disabled={!allowed} onClick={onAddPrinter}>
                  <PlusIcon aria-hidden />
                  Add printer
                </Button>
              </span>
            )}
          </OwnerOnly>
        </div>
      </div>
      {printers.length === 0 ? <EmptyLocation connector={connector} now={now} onAddPrinter={onAddPrinter} /> : <PrintersTable printers={printers} />}
    </section>
  );
}

/** The connector of a location, as a link to it: "Front PC is online". */
function LocationConnector({ connector, now }: { connector: AgentResponse | null; now: number }) {
  const { tenantId } = useShop();
  if (!connector) {
    return (
      <Link href={connectorsPath(tenantId)} className="text-muted-foreground hover:text-foreground inline-flex items-center gap-2 text-sm font-medium">
        <StatusDot tone="idle" />
        No connector yet
      </Link>
    );
  }
  const state = connectorState(connector, now);
  return (
    <Link href={connectorPath(tenantId, connector.id)} className="text-ink-soft hover:text-primary inline-flex items-center gap-2 text-sm font-medium">
      <StatusDot tone={state.tone} live={state.live} />
      {connector.name} {state.phrase}
    </Link>
  );
}

function EmptyLocation({ connector, now, onAddPrinter }: { connector: AgentResponse | null; now: number; onAddPrinter: () => void }) {
  const { tenantId } = useShop();
  const hint = emptyLocationHint(connector ? { name: connector.name, kind: connectorState(connector, now).kind } : null);
  return (
    <div className="border-hairline flex flex-wrap items-center gap-x-5 gap-y-3 border-y py-5">
      <PrinterGlyph tone="idle" ghost />
      <p className="text-muted-foreground min-w-0 flex-1 text-sm">{hint.text}</p>
      {hint.next === 'add' ? (
        <OwnerOnly>
          {(allowed) => (
            <Button variant="outline" size="sm" disabled={!allowed} onClick={onAddPrinter}>
              <SearchIcon aria-hidden />
              Find printers
            </Button>
          )}
        </OwnerOnly>
      ) : connector && hint.next !== 'setup' ? (
        <Button asChild variant="outline" size="sm">
          <Link href={connectorPath(tenantId, connector.id)}>{hint.next === 'pair' ? 'How to pair' : `Open ${connector.name}`}</Link>
        </Button>
      ) : (
        <Button asChild variant="outline" size="sm">
          <Link href={connectorsPath(tenantId)}>Set up a connector</Link>
        </Button>
      )}
    </div>
  );
}

function PrintersTable({ printers }: { printers: readonly PrinterResponse[] }) {
  return (
    <Table className="min-w-[680px] table-fixed">
      <TableHeader>
        <TableRow>
          <TableHead className="w-[36%]">Printer</TableHead>
          <TableHead className="w-[30%]">Status</TableHead>
          <TableHead className="w-[20%]">Price per side</TableHead>
          <TableHead className="w-[8%]">On</TableHead>
          <TableHead className="w-[6%]">
            <span className="sr-only">More</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {printers.map((printer) => (
          <PrinterRow key={printer.id} printer={printer} />
        ))}
      </TableBody>
    </Table>
  );
}

type RowDialog = 'test' | 'qr' | 'prices';

function PrinterRow({ printer }: { printer: PrinterResponse }) {
  const { tenantId } = useShop();
  const canManage = useCanManage();
  const [dialog, setDialog] = useState<RowDialog | null>(null);
  const power = usePrinterPower(printer, { onAddPrices: () => setDialog('prices') });
  const readiness = printerReadiness(printer);
  const model = printerModelText(printer);
  const openOnly = (which: RowDialog) => (open: boolean) => setDialog(open ? which : null);

  return (
    <TableRow>
      <TableCell>
        <div className="flex min-w-0 items-center gap-3">
          <PrinterGlyph tone={readiness.tone} shape={printerShape(printer.vendor)} />
          <div className="grid min-w-0">
            <Link href={printerPath(tenantId, printer.id)} className="hover:text-primary truncate font-semibold">
              {printer.name}
            </Link>
            {model ? <span className="text-muted-foreground truncate text-[13px]">{model}</span> : null}
          </div>
        </div>
      </TableCell>
      <TableCell className="whitespace-normal">
        <StatusText tone={readiness.tone} label={readiness.label} detail={readiness.detail} detailIsWarning={readiness.detailIsWarning} />
      </TableCell>
      <TableCell>
        <PriceCell printer={printer} onAdd={canManage ? () => setDialog('prices') : null} />
      </TableCell>
      <TableCell>
        <PrinterPowerSwitch printer={printer} power={power} />
      </TableCell>
      <TableCell className="text-right">
        {/* Not modal: a menu item opens a dialog, and a modal menu would hand the focus back to its trigger instead. */}
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={`More for ${printer.name}`}>
              <EllipsisIcon aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-52">
            <DropdownMenuItem asChild>
              <Link href={printerPath(tenantId, printer.id)}>
                <ArrowUpRightIcon aria-hidden />
                Open printer
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setDialog('test')}>
              <PrinterIcon aria-hidden />
              Print a test page
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setDialog('qr')}>
              <QrCodeIcon aria-hidden />
              Show QR sticker
            </DropdownMenuItem>
            {canManage ? (
              <>
                <DropdownMenuItem onSelect={() => setDialog('prices')}>
                  <TagIcon aria-hidden />
                  {printer.prices.length === 0 ? 'Add prices' : 'Edit prices'}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => power.request(!power.enabled)} disabled={power.pending}>
                  <PowerIcon aria-hidden />
                  {power.enabled ? 'Turn off' : 'Turn on'}
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
        <TestPageDialog printer={printer} power={power} open={dialog === 'test'} onOpenChange={openOnly('test')} />
        <QrStickerDialog printer={printer} open={dialog === 'qr'} onOpenChange={openOnly('qr')} />
        <PricesDialog printer={printer} open={dialog === 'prices'} onOpenChange={openOnly('prices')} />
      </TableCell>
    </TableRow>
  );
}

/** The lowest price per side of each color, with its ink; "from" when paper sizes cost differently. */
function PriceCell({ printer, onAdd }: { printer: PrinterResponse; onAdd: (() => void) | null }) {
  const summary = priceSummary(printer.prices);
  if (!summary.BW && !summary.COLOR) {
    return onAdd ? (
      <button type="button" onClick={onAdd} className="text-primary text-sm font-semibold underline-offset-4 hover:underline">
        Add prices
      </button>
    ) : (
      <span className="text-muted-foreground text-sm">No prices yet</span>
    );
  }
  return (
    <span className="grid gap-1 text-sm tabular-nums">
      {COLOR_MODES.map((mode) => {
        const price = summary[mode];
        return price ? (
          <span key={mode} className="flex items-center gap-2">
            <InkMark mode={mode} />
            <span>
              {COLOR_MODE_SHORT_LABEL[mode]} {price.from ? 'from ' : ''}
              <strong className="font-semibold">{formatCents(price.cents)}</strong>
            </span>
          </span>
        ) : null;
      })}
    </span>
  );
}
