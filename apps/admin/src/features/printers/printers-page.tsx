'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { PrinterCreateBody } from '@selfprint/api-contract';
import { DEFAULT_PRINT_LIMITS, SHOP_SETTING_BOUNDS } from '@selfprint/domain';
import { useMutation } from '@tanstack/react-query';
import { DownloadIcon, MapPinIcon, PlusIcon, PrinterIcon } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { ErrorAlert } from '@/components/app/error-alert';
import { NumberField, SelectField, TextField } from '@/components/app/form-fields';
import { PageSkeleton } from '@/components/app/loading';
import { OwnerOnly } from '@/components/app/owner-only';
import { PageHeader } from '@/components/app/page-header';
import { PrinterStatusBadge } from '@/components/app/status-badges';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { useApi } from '@/lib/api/api-provider';
import { errorText } from '@/lib/api/error-messages';
import { FORM_ZOD_OPTIONS } from '@/lib/forms';
import { VENDOR_LABEL } from '@/lib/labels';
import { printerPath, settingsPath } from '@/lib/routes';
import { useLocations } from '../settings/use-locations';
import { useShop } from '../shops/shop-context';
import { notTakingOrdersReason, savePrinterError } from './printer-rules';
import { usePrinters, useRefreshPrinters } from './use-printers';

export const VENDOR_OPTIONS = Object.entries(VENDOR_LABEL).map(([value, label]) => ({ value, label }));

export function PrintersPage() {
  const { tenantId } = useShop();
  const printers = usePrinters(tenantId);
  const locations = useLocations(tenantId);

  // One card per location, like "Location #1" in a shop admin: its connector downloads and its printers.
  const groups = (locations.data ?? []).map((location) => ({
    location,
    printers: (printers.data ?? []).filter((printer) => printer.location.id === location.id),
  }));

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Locations & Printers"
        description="Each location has its printers and the connector that sends them orders. A printer takes orders when it's linked, turned on and online."
        actions={
          <span className="flex flex-wrap justify-end gap-2">
            <Button asChild variant="outline">
              <Link href={settingsPath(tenantId)}>
                <MapPinIcon />
                Add or edit locations
              </Link>
            </Button>
            <OwnerOnly>
              {(allowed) =>
                allowed ? (
                  <AddPrinterDialog />
                ) : (
                  <Button disabled>
                    <PlusIcon />
                    Add printer
                  </Button>
                )
              }
            </OwnerOnly>
          </span>
        }
      />
      {printers.isPending || locations.isPending ? <PageSkeleton rows={1} /> : null}
      {printers.isError ? <ErrorAlert error={printers.error} onRetry={() => void printers.refetch()} /> : null}
      {locations.isError ? <ErrorAlert error={locations.error} onRetry={() => void locations.refetch()} /> : null}
      {printers.data && locations.data
        ? groups.map(({ location, printers: list }) => (
            <Card key={location.id}>
              <CardHeader className="flex flex-wrap items-start justify-between gap-3 border-b">
                <div className="grid gap-1">
                  <CardTitle className="flex items-center gap-2 text-lg">
                    <MapPinIcon className="text-primary size-4" aria-hidden />
                    {location.name}
                  </CardTitle>
                  <CardDescription>
                    {list.length === 1 ? '1 printer' : `${list.length} printers`}. Install the connector on a PC here to start printing.
                  </CardDescription>
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <Button asChild variant="outline" size="sm">
                    <a href="/downloads/printglider-edge-connector-x86_64.msi" download>
                      <DownloadIcon />
                      Connector for Windows
                    </a>
                  </Button>
                  <Button asChild variant="outline" size="sm">
                    <a href="/downloads/printglider-edge-connector-linux-x86_64.tar.gz" download>
                      <DownloadIcon />
                      Connector for Linux
                    </a>
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                {list.length === 0 ? (
                  <p className="text-muted-foreground py-4 text-center text-sm">No printers here yet. Press &ldquo;Add printer&rdquo; to add one.</p>
                ) : (
                  <ul className="divide-y">
                    {list.map((printer) => {
                      const reason = notTakingOrdersReason(printer);
                      return (
                        <li key={printer.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                          <div className="flex min-w-0 items-center gap-3">
                            <span className="bg-primary/10 text-primary grid size-10 place-items-center rounded-lg">
                              <PrinterIcon className="size-5" aria-hidden />
                            </span>
                            <div className="grid min-w-0">
                              <span className="truncate font-medium">{printer.name}</span>
                              <span className="text-muted-foreground text-xs">
                                {VENDOR_LABEL[printer.vendor]}
                                {printer.model ? ` ${printer.model}` : ''}
                                {printer.ippUri ? '' : ' · not linked yet'}
                              </span>
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center justify-end gap-2">
                            <PrinterStatusBadge status={printer.status} />
                            {reason ? <Badge variant="secondary">{reason}</Badge> : <Badge variant="success">Taking orders</Badge>}
                            <Button asChild variant="outline" size="sm">
                              <Link href={printerPath(tenantId, printer.id)}>Settings</Link>
                            </Button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </CardContent>
            </Card>
          ))
        : null}
    </div>
  );
}

/** Add a printer without a device (D-131): it gets its QR and prices now, and is linked from a connector's search. */
function AddPrinterDialog() {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          <PlusIcon />
          Add printer
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add printer</DialogTitle>
          <DialogDescription>Name it and choose its location. Next you&apos;ll link it, set prices and print its QR sticker.</DialogDescription>
        </DialogHeader>
        {open ? <AddPrinterForm /> : null}
      </DialogContent>
    </Dialog>
  );
}

function AddPrinterForm() {
  const { tenantId } = useShop();
  const api = useApi();
  const router = useRouter();
  const refresh = useRefreshPrinters(tenantId);
  const locations = useLocations(tenantId);
  const onlyLocation = locations.data?.length === 1 ? locations.data[0]?.id : undefined;

  const form = useForm({
    resolver: zodResolver(PrinterCreateBody, FORM_ZOD_OPTIONS),
    defaultValues: {
      name: '',
      vendor: 'OTHER',
      model: null,
      locationId: onlyLocation ?? '',
      enabled: true,
      maxPages: DEFAULT_PRINT_LIMITS.maxPages,
      maxCopies: DEFAULT_PRINT_LIMITS.maxCopies,
    },
  });

  // With one location there is nothing to choose: fill it in once the list arrives.
  useEffect(() => {
    if (onlyLocation && form.getValues('locationId') === '') form.setValue('locationId', onlyLocation);
  }, [onlyLocation, form]);

  const create = useMutation({
    mutationFn: (body: PrinterCreateBody) => api('createPrinter', { params: { tenantId }, body }),
    onSuccess: async (printer) => {
      await refresh();
      toast.success('Printer added. Now link it and set its prices.');
      router.push(printerPath(tenantId, printer.id));
    },
    onError: (error) => toast.error(errorText(error, savePrinterError)),
  });

  const locationOptions = (locations.data ?? []).map((location) => ({ value: location.id, label: location.name }));

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit((body) => create.mutate(body))} className="grid gap-4">
        <TextField control={form.control} name="name" label="Name" description="What customers see, e.g. Front desk." />
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField control={form.control} name="vendor" label="Brand" options={VENDOR_OPTIONS} />
          <TextField control={form.control} name="model" label="Model" nullable placeholder="Optional" />
        </div>
        <SelectField control={form.control} name="locationId" label="Location" options={locationOptions} placeholder="Choose a location" />
        <div className="grid gap-4 sm:grid-cols-2">
          <NumberField
            control={form.control}
            name="maxPages"
            label="Most pages per file"
            min={SHOP_SETTING_BOUNDS.maxPages.min}
            max={SHOP_SETTING_BOUNDS.maxPages.max}
          />
          <NumberField
            control={form.control}
            name="maxCopies"
            label="Most copies per order"
            min={SHOP_SETTING_BOUNDS.maxCopies.min}
            max={SHOP_SETTING_BOUNDS.maxCopies.max}
          />
        </div>
        <DialogFooter>
          <Button type="submit" disabled={create.isPending}>
            {create.isPending ? 'Saving…' : 'Add printer'}
          </Button>
        </DialogFooter>
      </form>
    </Form>
  );
}
