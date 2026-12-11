'use client';

import type { PrinterResponse } from '@selfprint/api-contract';
import { MapPinIcon, MapPinPlusIcon, PencilIcon, PlusIcon, PrinterIcon, QrCodeIcon, SearchIcon, Trash2Icon } from 'lucide-react';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { ErrorAlert } from '@/components/app/error-alert';
import { PageSkeleton } from '@/components/app/loading';
import { OwnerOnly } from '@/components/app/owner-only';
import { PageHeader } from '@/components/app/page-header';
import { StatusText } from '@/components/app/status-icon';
import { PrinterGlyph, printerShape } from '@/components/art/glyphs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { countOf } from '@/lib/format';
import { locationPath, printerPath } from '@/lib/routes';
import { cn } from '@/lib/utils';
import { LocationDialog } from '../locations/location-dialog';
import { useLocations } from '../locations/use-locations';
import { useCanManage, useShop } from '../shops/shop-context';
import { AddPrinterDialog } from './add-printer-dialog';
import { DeletePrinterDialog } from './delete-printer-dialog';
import { EditPrinterDialog } from './edit-printer-dialog';
import { LinkPrinterDialog } from './link-printer-dialog';
import { PriceCell } from './price-cell';
import { PricesDialog } from './prices-dialog';
import { addressHost } from './printer-address';
import { PrinterPowerSwitch, usePrinterPower } from './printer-power';
import { matchesPrinterFilter, printerFilterCounts, printerModelText, printerReadiness, type PrinterFilter } from './printer-rules';
import { QrStickerDialog, ReissueQrDialog } from './qr-sticker';
import { TestPageDialog } from './test-page-dialog';
import { usePrinters } from './use-printers';

const FILTERS: readonly { value: PrinterFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'ready', label: 'Ready' },
  { value: 'look', label: 'Needs a look' },
  { value: 'off', label: 'Off' },
];

const ALL_LOCATIONS = 'all';

/**
 * Printers: every printer of the shop in one table (D-152), narrowed by state, by location and by name. Each row
 * has all it can do in sight: its state, where it prints (and linking or changing it), its prices, the switch, a
 * test page, its QR sticker and editing. The locations themselves have their own page.
 */
export function PrintersPage() {
  const { tenantId } = useShop();
  const printers = usePrinters(tenantId);
  const locations = useLocations(tenantId);
  const [filter, setFilter] = useState<PrinterFilter>('all');
  const [place, setPlace] = useState<string>(ALL_LOCATIONS);
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const [addingLocation, setAddingLocation] = useState(false);

  const allPrinters = printers.data ?? [];
  const allLocations = locations.data ?? [];
  // A location deleted while it was chosen shows all again.
  const placeId = allLocations.some((location) => location.id === place) ? place : ALL_LOCATIONS;
  const order = new Map(allLocations.map((location, index) => [location.id, index]));
  const inPlace = allPrinters
    .filter((printer) => placeId === ALL_LOCATIONS || printer.location.id === placeId)
    .sort((a, b) => (order.get(a.location.id) ?? 0) - (order.get(b.location.id) ?? 0));
  const counts = printerFilterCounts(inPlace);
  const shown = inPlace.filter((printer) => matchesPrinterFilter(printer, filter, search));
  const showLocation = allLocations.length > 1;

  return (
    <>
      <PageHeader
        title="Printers"
        description={
          printers.data && locations.data
            ? `${countOf(allPrinters.length, 'printer', 'printers')} in ${countOf(allLocations.length, 'location', 'locations')}.`
            : 'Every printer of the shop and what it needs to take orders.'
        }
        actions={
          <OwnerOnly>
            {(allowed) => (
              <Button disabled={!allowed} onClick={() => setAdding(true)}>
                <PlusIcon aria-hidden />
                Add printer
              </Button>
            )}
          </OwnerOnly>
        }
      />

      {printers.isError ? <ErrorAlert error={printers.error} onRetry={() => void printers.refetch()} /> : null}
      {locations.isError ? <ErrorAlert error={locations.error} onRetry={() => void locations.refetch()} /> : null}
      {printers.isPending || locations.isPending ? <PageSkeleton rows={2} /> : null}

      {printers.data && locations.data ? (
        allLocations.length === 0 ? (
          <Empty
            icon={<MapPinIcon className="size-7" aria-hidden />}
            title="Add your first location"
            text="Every printer belongs to a location, like a store or a library branch. Its address sets the sales tax and its time zone."
            action={
              <OwnerOnly>
                {(allowed) => (
                  <Button disabled={!allowed} onClick={() => setAddingLocation(true)}>
                    <MapPinPlusIcon aria-hidden />
                    Add location
                  </Button>
                )}
              </OwnerOnly>
            }
          />
        ) : allPrinters.length === 0 ? (
          <Empty
            icon={<PrinterIcon className="size-7" aria-hidden />}
            title="Add your first printer"
            text="The connector at its location finds it on the network, or you type its address. Then it gets prices and its QR sticker."
            action={
              <OwnerOnly>
                {(allowed) => (
                  <Button disabled={!allowed} onClick={() => setAdding(true)}>
                    <PlusIcon aria-hidden />
                    Add printer
                  </Button>
                )}
              </OwnerOnly>
            }
          />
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
              <div className="mb-2 flex w-full flex-wrap gap-2 sm:w-auto">
                {showLocation ? (
                  <Select value={placeId} onValueChange={setPlace}>
                    <SelectTrigger className="w-full sm:w-48" aria-label="Location">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL_LOCATIONS}>All locations</SelectItem>
                      {allLocations.map((location) => (
                        <SelectItem key={location.id} value={location.id}>
                          {location.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : null}
                <label className="relative w-full sm:w-56">
                  <span className="sr-only">Search printers</span>
                  <SearchIcon className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" aria-hidden />
                  <Input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search printers" className="pl-8" />
                </label>
              </div>
            </div>

            {shown.length === 0 ? (
              <p className="text-muted-foreground flex flex-wrap items-center gap-3 py-6">
                No printers match.
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setFilter('all');
                    setPlace(ALL_LOCATIONS);
                    setSearch('');
                  }}
                >
                  Show all printers
                </Button>
              </p>
            ) : (
              // Fixed widths for the switch and the four actions, so they never leave the screen; Status takes the rest.
              <Table className={cn('table-fixed', showLocation ? 'min-w-[920px]' : 'min-w-[840px]')}>
                <TableHeader>
                  <TableRow>
                    <TableHead className={showLocation ? 'w-[19%]' : 'w-[23%]'}>Printer</TableHead>
                    {showLocation ? <TableHead className="w-[10%]">Location</TableHead> : null}
                    <TableHead>Status</TableHead>
                    <TableHead className="w-[13%]">Prints to</TableHead>
                    <TableHead className="w-[15%]">Price per side</TableHead>
                    <TableHead className="w-[4.5rem]">On</TableHead>
                    <TableHead className="w-[11rem]">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shown.map((printer) => (
                    <PrinterRow key={printer.id} printer={printer} showLocation={showLocation} />
                  ))}
                </TableBody>
              </Table>
            )}
          </>
        )
      ) : null}

      <AddPrinterDialog open={adding} onOpenChange={setAdding} {...(placeId !== ALL_LOCATIONS ? { defaultLocationId: placeId } : {})} />
      <LocationDialog open={addingLocation} onOpenChange={setAddingLocation} />
    </>
  );
}

/** A page with nothing to list yet: what goes here, and the one button that starts it. */
function Empty({ icon, title, text, action }: { icon: ReactNode; title: string; text: string; action: ReactNode }) {
  return (
    <div className="border-hairline grid justify-items-start gap-3 border-y py-10">
      <span className="text-primary-strong">{icon}</span>
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="text-muted-foreground max-w-xl">{text}</p>
      {action}
    </div>
  );
}

type RowDialog = 'test' | 'qr' | 'reissue' | 'prices' | 'edit' | 'link' | 'delete';

function PrinterRow({ printer, showLocation }: { printer: PrinterResponse; showLocation: boolean }) {
  const { tenantId } = useShop();
  const canManage = useCanManage();
  const [dialog, setDialog] = useState<RowDialog | null>(null);
  const power = usePrinterPower(printer, { onAddPrices: () => setDialog('prices') });
  const readiness = printerReadiness(printer);
  const model = printerModelText(printer);
  // A dialog that closes clears only itself: reissuing opens the new sticker as its confirmation closes.
  const openOnly = (which: RowDialog) => (open: boolean) => setDialog((current) => (open ? which : current === which ? null : current));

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
      {showLocation ? (
        <TableCell>
          <Link href={locationPath(tenantId, printer.location.id)} className="text-ink-soft hover:text-primary block truncate">
            {printer.location.name}
          </Link>
        </TableCell>
      ) : null}
      <TableCell className="whitespace-normal">
        <StatusText tone={readiness.tone} glyph={readiness.glyph} label={readiness.label} detail={readiness.detail} detailIsWarning={readiness.detailIsWarning} />
      </TableCell>
      <TableCell>
        <div className="grid min-w-0 justify-items-start gap-0.5">
          {printer.ippUri ? (
            <span className="max-w-full truncate font-mono text-[13px]" title={printer.ippUri}>
              {addressHost(printer.ippUri)}
            </span>
          ) : (
            <span className="text-muted-foreground text-sm">Not linked</span>
          )}
          {printer.linked && printer.agent ? <span className="text-muted-foreground max-w-full truncate text-[13px]">via {printer.agent.name}</span> : null}
          {canManage ? (
            <button type="button" onClick={() => setDialog('link')} className="text-primary text-[13px] font-semibold underline-offset-4 hover:underline">
              {printer.linked ? 'Change' : 'Link it'}
            </button>
          ) : null}
        </div>
      </TableCell>
      <TableCell>
        {canManage && printer.prices.length > 0 ? (
          <button type="button" onClick={() => setDialog('prices')} title="Edit prices" className="hover:text-primary rounded-md text-left">
            <span className="sr-only">Edit prices: </span>
            <PriceCell printer={printer} onAdd={null} />
          </button>
        ) : (
          <PriceCell printer={printer} onAdd={canManage ? () => setDialog('prices') : null} />
        )}
      </TableCell>
      <TableCell>
        <PrinterPowerSwitch printer={printer} power={power} />
      </TableCell>
      <TableCell>
        <div className="flex justify-end gap-0.5">
          <RowAction label="Print a test page" name={printer.name} onClick={() => setDialog('test')}>
            <PrinterIcon aria-hidden />
          </RowAction>
          <RowAction label="QR sticker" name={printer.name} onClick={() => setDialog('qr')}>
            <QrCodeIcon aria-hidden />
          </RowAction>
          {canManage ? (
            <>
              <RowAction label="Edit" name={printer.name} onClick={() => setDialog('edit')}>
                <PencilIcon aria-hidden />
              </RowAction>
              {/* Last, and red only on hover; typing the name confirms it (D-155). */}
              <RowAction label="Delete" name={printer.name} onClick={() => setDialog('delete')} destructive>
                <Trash2Icon aria-hidden />
              </RowAction>
            </>
          ) : null}
        </div>
        <TestPageDialog printer={printer} power={power} open={dialog === 'test'} onOpenChange={openOnly('test')} />
        <QrStickerDialog printer={printer} open={dialog === 'qr'} onOpenChange={openOnly('qr')} onReissue={() => setDialog('reissue')} />
        <ReissueQrDialog printer={printer} open={dialog === 'reissue'} onOpenChange={openOnly('reissue')} onReissued={() => setDialog('qr')} />
        <PricesDialog printer={printer} open={dialog === 'prices'} onOpenChange={openOnly('prices')} />
        <EditPrinterDialog printer={printer} open={dialog === 'edit'} onOpenChange={openOnly('edit')} />
        <LinkPrinterDialog printer={printer} open={dialog === 'link'} onOpenChange={openOnly('link')} />
        <DeletePrinterDialog printer={printer} open={dialog === 'delete'} onOpenChange={openOnly('delete')} />
      </TableCell>
    </TableRow>
  );
}

/** One action of a row, as an icon with its name on hover; the name read aloud says which printer. */
function RowAction({
  label,
  name,
  onClick,
  destructive = false,
  children,
}: {
  label: string;
  name: string;
  onClick: () => void;
  destructive?: boolean;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={cn('size-9', destructive && 'hover:text-destructive')}
          aria-label={`${label}: ${name}`}
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
