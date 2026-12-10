'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { PrinterPatchBody, type PrinterResponse } from '@selfprint/api-contract';
import { SHOP_SETTING_BOUNDS } from '@selfprint/domain';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftIcon, LinkIcon, SearchIcon, UnlinkIcon } from 'lucide-react';
import Link from 'next/link';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { ErrorAlert } from '@/components/app/error-alert';
import { NumberField, SelectField, SwitchField, TextField } from '@/components/app/form-fields';
import { PageSkeleton } from '@/components/app/loading';
import { OWNER_ONLY_TEXT, OwnerOnly } from '@/components/app/owner-only';
import { PageHeader } from '@/components/app/page-header';
import { StepSection } from '@/components/app/step-section';
import { PrinterStatusBadge } from '@/components/app/status-badges';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Form } from '@/components/ui/form';
import { useApi } from '@/lib/api/api-provider';
import { isApiRequestError } from '@/lib/api/client';
import { errorText } from '@/lib/api/error-messages';
import { queryKeys } from '@/lib/api/query-keys';
import { FORM_ZOD_OPTIONS, markServerIssues, pickDirty } from '@/lib/forms';
import { formatDateTime } from '@/lib/format';
import { connectorPath, connectorsPath, printersPath } from '@/lib/routes';
import { useLocations } from '../settings/use-locations';
import { useCanManage, useShop } from '../shops/shop-context';
import { PricesCard } from './prices-card';
import { notTakingOrdersReason, printerPathError, savePrinterError, statusReasonsText } from './printer-rules';
import { VENDOR_OPTIONS } from './printers-page';
import { QrCard } from './qr-card';
import { TestPageCard } from './test-page-card';
import { usePrinter, useRefreshPrinters } from './use-printers';

export function PrinterPage({ printerId }: { printerId: string }) {
  const { tenantId } = useShop();
  const printer = usePrinter(tenantId, printerId);

  const back = (
    <Button asChild variant="ghost" size="sm" className="w-fit">
      <Link href={printersPath(tenantId)}>
        <ArrowLeftIcon />
        Locations &amp; Printers
      </Link>
    </Button>
  );

  if (printer.isPending) return <PageSkeleton />;
  if (printer.isError) {
    return (
      <div className="grid gap-6">
        <PageHeader title="Printer" back={back} />
        <ErrorAlert error={printer.error} describe={printerPathError} onRetry={() => void printer.refetch()} />
      </div>
    );
  }

  const data = printer.data;
  const reason = notTakingOrdersReason(data);
  return (
    <div className="grid gap-6">
      <PageHeader
        back={back}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {data.name}
            <PrinterStatusBadge status={data.status} />
            {reason ? <Badge variant="secondary">{reason}</Badge> : <Badge variant="success">Taking orders</Badge>}
          </span>
        }
        description={statusReasonsText(data.statusReasons)}
      />
      <StepSection step={1} title="Printer settings" description="Name, brand and limits: how customers and your staff identify it.">
        <GeneralCard printer={data} />
      </StepSection>
      <StepSection step={2} title="Connection" description="The device on your network this printer sends jobs to, through the location's connector.">
        <DeviceCard printer={data} />
      </StepSection>
      <StepSection step={3} title="Print and copy prices" description="What a page costs, by paper size and color.">
        <PricesCard printer={data} />
      </StepSection>
      <StepSection step={4} title="QR sticker" description="Print it and stick it on the printer. Customers scan it to print.">
        <QrCard printer={data} />
      </StepSection>
      <StepSection step={5} title="Test the whole flow" description="Send one page from here to the printer to check everything works.">
        <TestPageCard printer={data} ready={!reason && data.status !== 'OFFLINE' && data.status !== 'ERROR'} />
      </StepSection>
    </div>
  );
}

const GENERAL_FIELDS = ['name', 'vendor', 'model', 'locationId', 'enabled', 'maxPages', 'maxCopies'] as const;

/** Name, brand, location, limits and whether it takes orders (D-117). Only what changed is sent. */
function GeneralCard({ printer }: { printer: PrinterResponse }) {
  const { tenantId } = useShop();
  const canManage = useCanManage();
  const api = useApi();
  const queryClient = useQueryClient();
  const refresh = useRefreshPrinters(tenantId);
  const locations = useLocations(tenantId);

  const form = useForm({
    resolver: zodResolver(PrinterPatchBody, FORM_ZOD_OPTIONS),
    values: {
      name: printer.name,
      vendor: printer.vendor,
      model: printer.model,
      locationId: printer.location.id,
      enabled: printer.enabled,
      maxPages: printer.maxPages,
      maxCopies: printer.maxCopies,
    },
  });

  const save = useMutation({
    mutationFn: (body: PrinterPatchBody) => api('updatePrinter', { params: { tenantId, printerId: printer.id }, body }),
    onSuccess: async (updated) => {
      queryClient.setQueryData(queryKeys.printer(tenantId, printer.id), updated);
      await refresh();
      toast.success('Printer saved.');
    },
    onError: (error) => {
      if (isApiRequestError(error) && markServerIssues(error.issues, GENERAL_FIELDS, form.setError)) return;
      toast.error(errorText(error, savePrinterError));
    },
  });

  const locationOptions = (locations.data ?? [printer.location]).map((location) => ({ value: location.id, label: location.name }));
  const disabled = !canManage;

  return (
    <Card>
      <CardHeader>
        <CardTitle>General</CardTitle>
      </CardHeader>
      <Form {...form}>
        <form onSubmit={form.handleSubmit((values) => save.mutate(pickDirty(values, form.formState.dirtyFields)))} className="grid gap-6">
          <CardContent className="grid gap-4">
            <TextField control={form.control} name="name" label="Name" description="What the customer sees." disabled={disabled} />
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField control={form.control} name="vendor" label="Brand" options={VENDOR_OPTIONS} disabled={disabled} />
              <TextField control={form.control} name="model" label="Model" nullable disabled={disabled} />
            </div>
            <SelectField
              control={form.control}
              name="locationId"
              label="Location"
              options={locationOptions}
              disabled={disabled}
              description={printer.agent ? 'Its connector must be in the same location.' : undefined}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <NumberField
                control={form.control}
                name="maxPages"
                label="Most pages per file"
                min={SHOP_SETTING_BOUNDS.maxPages.min}
                max={SHOP_SETTING_BOUNDS.maxPages.max}
                disabled={disabled}
              />
              <NumberField
                control={form.control}
                name="maxCopies"
                label="Most copies per order"
                min={SHOP_SETTING_BOUNDS.maxCopies.min}
                max={SHOP_SETTING_BOUNDS.maxCopies.max}
                disabled={disabled}
              />
            </div>
            <SwitchField
              control={form.control}
              name="enabled"
              label="Takes orders"
              description="Turn it off to retire the printer. Printers are never deleted, so their orders keep their history."
              disabled={disabled}
            />
          </CardContent>
          <CardFooter className="justify-end">
            {canManage ? (
              <Button type="submit" disabled={!form.formState.isDirty || save.isPending}>
                {save.isPending ? 'Saving…' : 'Save changes'}
              </Button>
            ) : (
              <p className="text-muted-foreground text-sm">{OWNER_ONLY_TEXT}</p>
            )}
          </CardFooter>
        </form>
      </Form>
    </Card>
  );
}

/** The device this printer prints on (D-131, D-134): linked from a connector's search, unlinked here. */
function DeviceCard({ printer }: { printer: PrinterResponse }) {
  const { tenantId } = useShop();
  const api = useApi();
  const queryClient = useQueryClient();
  const refresh = useRefreshPrinters(tenantId);

  const unlink = useMutation({
    mutationFn: () => api('updatePrinter', { params: { tenantId, printerId: printer.id }, body: { ippUri: null } }),
    onSuccess: async (updated) => {
      queryClient.setQueryData(queryKeys.printer(tenantId, printer.id), updated);
      await refresh();
      toast.success('Printer unlinked.');
    },
    onError: (error) => toast.error(errorText(error, savePrinterError)),
  });

  const searchHref = printer.agent ? connectorPath(tenantId, printer.agent.id) : connectorsPath(tenantId);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <LinkIcon className="size-4" aria-hidden />
          Device
        </CardTitle>
        <CardDescription>
          {printer.linked
            ? 'Orders for this printer print on this device, through its connector.'
            : "This printer isn't linked to a device, so it doesn't take orders. To link it, search for printers from a connector of the same location."}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3 text-sm">
        {printer.ippUri ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1">
            <dt className="text-muted-foreground">Address</dt>
            <dd className="font-mono break-all">{printer.ippUri}</dd>
            {printer.deviceUuid ? (
              <>
                <dt className="text-muted-foreground">Device id</dt>
                <dd className="font-mono break-all">{printer.deviceUuid}</dd>
              </>
            ) : null}
            <dt className="text-muted-foreground">Connector</dt>
            <dd>{printer.agent?.name ?? 'No connector'}</dd>
            {printer.statusChangedAt ? (
              <>
                <dt className="text-muted-foreground">Status since</dt>
                <dd>{formatDateTime(printer.statusChangedAt)}</dd>
              </>
            ) : null}
          </dl>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button asChild variant={printer.linked ? 'outline' : 'default'} size="sm">
            <Link href={searchHref}>
              <SearchIcon />
              Find printers
            </Link>
          </Button>
          {printer.ippUri ? (
            <OwnerOnly>
              {(allowed) =>
                allowed ? (
                  <ConfirmDialog
                    trigger={
                      <Button variant="outline" size="sm">
                        <UnlinkIcon />
                        Unlink
                      </Button>
                    }
                    title="Unlink this printer?"
                    description="It stops taking orders until you link it again. Its QR sticker and prices stay."
                    confirmLabel="Unlink"
                    destructive
                    onConfirm={() => unlink.mutateAsync()}
                  />
                ) : (
                  <Button variant="outline" size="sm" disabled>
                    <UnlinkIcon />
                    Unlink
                  </Button>
                )
              }
            </OwnerOnly>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
