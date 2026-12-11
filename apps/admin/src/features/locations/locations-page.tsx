'use client';

import type { AgentResponse, LocationResponse, PrinterResponse } from '@selfprint/api-contract';
import { MapPinIcon, MapPinPlusIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { ErrorAlert } from '@/components/app/error-alert';
import { PageSkeleton } from '@/components/app/loading';
import { OwnerOnly } from '@/components/app/owner-only';
import { PageHeader } from '@/components/app/page-header';
import { StatusText } from '@/components/app/status-icon';
import { PrinterGlyph, printerShape } from '@/components/art/glyphs';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { countOf } from '@/lib/format';
import { printerPath } from '@/lib/routes';
import { useNow } from '@/lib/use-now';
import { connectorState, emptyLocationHint, locationConnector } from '../connectors/connector-rules';
import { LocationConnector } from '../connectors/location-connector';
import { useAgents } from '../connectors/use-agents';
import { AddPrinterDialog } from '../printers/add-printer-dialog';
import { printerModelText, printerReadiness } from '../printers/printer-rules';
import { usePrinters } from '../printers/use-printers';
import { useShop } from '../shops/shop-context';
import { DeleteLocationDialog, LocationDialog } from './location-dialog';
import { locationLine } from './location-text';
import { useLocations } from './use-locations';

/**
 * Locations (D-152): one flat section per place with printers, with its address and time zone, the connector there
 * and the one thing it needs (set up, paired, turned on), and its printers. Locations are added, edited and deleted
 * here (D-155), and a printer is added to one from its section. Every printer's options are on the Printers page.
 */
export function LocationsPage() {
  const { tenantId } = useShop();
  const locations = useLocations(tenantId);
  const printers = usePrinters(tenantId);
  const agents = useAgents(tenantId);
  const now = useNow(30_000);
  const [editing, setEditing] = useState<LocationResponse | 'new' | null>(null);
  const [deleting, setDeleting] = useState<LocationResponse | null>(null);
  const [addingTo, setAddingTo] = useState<string | null>(null);

  const allLocations = locations.data ?? [];
  const allPrinters = printers.data ?? [];

  return (
    <>
      <PageHeader
        title="Locations"
        description={
          locations.data
            ? `${countOf(allLocations.length, 'location', 'locations')}, each with its address, its connector and its printers.`
            : 'Your shop’s places, the connector in each one and its printers.'
        }
        actions={
          <OwnerOnly>
            {(allowed) => (
              <Button disabled={!allowed} onClick={() => setEditing('new')}>
                <MapPinPlusIcon aria-hidden />
                Add location
              </Button>
            )}
          </OwnerOnly>
        }
      />

      {locations.isError ? <ErrorAlert error={locations.error} onRetry={() => void locations.refetch()} /> : null}
      {printers.isError ? <ErrorAlert error={printers.error} onRetry={() => void printers.refetch()} /> : null}
      {agents.isError ? <ErrorAlert error={agents.error} onRetry={() => void agents.refetch()} /> : null}
      {locations.isPending || printers.isPending ? <PageSkeleton rows={2} /> : null}

      {locations.data && printers.data ? (
        allLocations.length === 0 ? (
          <NoLocations onAdd={() => setEditing('new')} />
        ) : (
          <div className="grid gap-12">
            {allLocations.map((location) => (
              <LocationSection
                key={location.id}
                location={location}
                printers={allPrinters.filter((printer) => printer.location.id === location.id)}
                agents={agents.data ?? null}
                now={now}
                onEdit={() => setEditing(location)}
                onDelete={() => setDeleting(location)}
                onAddPrinter={() => setAddingTo(location.id)}
              />
            ))}
          </div>
        )
      ) : null}

      <LocationDialog
        {...(editing && editing !== 'new' ? { location: editing, onDelete: () => setDeleting(editing) } : {})}
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
      />
      {deleting ? <DeleteLocationDialog location={deleting} open onOpenChange={(open) => !open && setDeleting(null)} /> : null}
      <AddPrinterDialog open={addingTo !== null} onOpenChange={(open) => !open && setAddingTo(null)} {...(addingTo ? { defaultLocationId: addingTo } : {})} />
    </>
  );
}

function NoLocations({ onAdd }: { onAdd: () => void }) {
  return (
    <div className="border-hairline grid justify-items-start gap-3 border-y py-10">
      <MapPinIcon className="text-primary-strong size-7" aria-hidden />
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
  onDelete,
  onAddPrinter,
}: {
  location: LocationResponse;
  printers: readonly PrinterResponse[];
  /** Null while the connectors load: the line waits instead of saying there is none. */
  agents: readonly AgentResponse[] | null;
  now: number;
  onEdit: () => void;
  onDelete: () => void;
  onAddPrinter: () => void;
}) {
  const { tenantId } = useShop();
  const connector = agents ? locationConnector(agents, location.id, now) : null;
  const state = connector ? connectorState(connector, now) : null;
  const headingId = `location-${location.id}-name`;
  return (
    // Its id is where a link to the location lands (locationPath).
    <section id={`location-${location.id}`} aria-labelledby={headingId} className="grid scroll-mt-24 gap-4">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <MapPinIcon className="text-primary-strong mt-1 size-5 shrink-0" aria-hidden />
          <div className="grid min-w-0 gap-0.5">
            <h2 id={headingId} className="text-lg font-semibold">
              {location.name}
            </h2>
            <p className="text-muted-foreground text-[13px]">{locationLine(location)}</p>
          </div>
        </div>
        <OwnerOnly>
          {(allowed) => (
            <span className="flex gap-2">
              {/* First and quiet, away from the everyday buttons; typing the name confirms it (D-155). */}
              <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-destructive"
                disabled={!allowed}
                onClick={onDelete}
                aria-label={`Delete ${location.name}`}
              >
                <Trash2Icon aria-hidden />
                Delete
              </Button>
              <Button variant="ghost" size="sm" disabled={!allowed} onClick={onEdit}>
                <PencilIcon aria-hidden />
                Edit
              </Button>
              <Button variant="outline" size="sm" disabled={!allowed} onClick={onAddPrinter}>
                <PlusIcon aria-hidden />
                Add printer
              </Button>
            </span>
          )}
        </OwnerOnly>
      </div>
      {agents ? <LocationConnector location={location} connector={connector} now={now} /> : null}
      {printers.length === 0 ? (
        <div className="border-hairline flex items-center gap-x-5 border-y py-5">
          <PrinterGlyph tone="idle" ghost />
          <p className="text-muted-foreground min-w-0 flex-1 text-sm">
            {emptyLocationHint(connector && state ? { name: connector.name, kind: state.kind } : null)}
          </p>
        </div>
      ) : (
        <Table className="min-w-[560px] table-fixed">
          <TableHeader>
            <TableRow>
              <TableHead className="w-[45%]">Printer</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {printers.map((printer) => {
              const readiness = printerReadiness(printer);
              const model = printerModelText(printer);
              return (
                <TableRow key={printer.id}>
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
                    <StatusText tone={readiness.tone} glyph={readiness.glyph} label={readiness.label} detail={readiness.detail} detailIsWarning={readiness.detailIsWarning} />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </section>
  );
}
