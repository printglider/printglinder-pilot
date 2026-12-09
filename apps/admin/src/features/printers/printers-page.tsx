'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { PrinterCreateBody } from '@selfprint/api-contract';
import { DEFAULT_PRINT_LIMITS, SHOP_SETTING_BOUNDS } from '@selfprint/domain';
import { useMutation } from '@tanstack/react-query';
import { PlusIcon } from 'lucide-react';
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
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useApi } from '@/lib/api/api-provider';
import { errorText } from '@/lib/api/error-messages';
import { FORM_ZOD_OPTIONS } from '@/lib/forms';
import { VENDOR_LABEL } from '@/lib/labels';
import { printerPath } from '@/lib/routes';
import { useLocations } from '../settings/use-locations';
import { useShop } from '../shops/shop-context';
import { notTakingOrdersReason, savePrinterError } from './printer-rules';
import { usePrinters, useRefreshPrinters } from './use-printers';

export const VENDOR_OPTIONS = Object.entries(VENDOR_LABEL).map(([value, label]) => ({ value, label }));

export function PrintersPage() {
  const { tenantId } = useShop();
  const printers = usePrinters(tenantId);

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Printers"
        description="Each printer has its own QR sticker and prices. It takes orders when it's linked to a device, enabled and online."
        actions={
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
        }
      />
      {printers.isPending ? <PageSkeleton rows={1} /> : null}
      {printers.isError ? <ErrorAlert error={printers.error} onRetry={() => void printers.refetch()} /> : null}
      {printers.data ? (
        <Card>
          <CardContent>
            {printers.data.length === 0 ? (
              <p className="text-muted-foreground text-sm">No printers yet.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Location</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Orders</TableHead>
                    <TableHead>
                      <span className="sr-only">Open</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {printers.data.map((printer) => {
                    const reason = notTakingOrdersReason(printer);
                    return (
                      <TableRow key={printer.id}>
                        <TableCell>
                          <div className="grid">
                            <span className="font-medium">{printer.name}</span>
                            <span className="text-muted-foreground text-xs">
                              {VENDOR_LABEL[printer.vendor]}
                              {printer.model ? ` ${printer.model}` : ''}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell>{printer.location.name}</TableCell>
                        <TableCell>
                          <PrinterStatusBadge status={printer.status} />
                        </TableCell>
                        <TableCell>
                          {reason ? <Badge variant="secondary">{reason}</Badge> : <Badge variant="success">Taking orders</Badge>}
                        </TableCell>
                        <TableCell className="text-right">
                          <Button asChild variant="outline" size="sm">
                            <Link href={printerPath(tenantId, printer.id)}>Open</Link>
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      ) : null}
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
          <DialogDescription>Add it first, then link it to a device found by a connector of its location.</DialogDescription>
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
      toast.success('Printer added. Now link it to a device.');
      router.push(printerPath(tenantId, printer.id));
    },
    onError: (error) => toast.error(errorText(error, savePrinterError)),
  });

  const locationOptions = (locations.data ?? []).map((location) => ({ value: location.id, label: location.name }));

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit((body) => create.mutate(body))} className="grid gap-4">
        <TextField control={form.control} name="name" label="Name" description="What the customer sees, e.g. Front desk." />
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
