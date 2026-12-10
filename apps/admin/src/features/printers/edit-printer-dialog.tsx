'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { PrinterPatchBody, type PrinterResponse } from '@selfprint/api-contract';
import { SHOP_SETTING_BOUNDS } from '@selfprint/domain';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { NumberField, SelectField, TextField } from '@/components/app/form-fields';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { useApi } from '@/lib/api/api-provider';
import { isApiRequestError } from '@/lib/api/client';
import { errorText } from '@/lib/api/error-messages';
import { queryKeys } from '@/lib/api/query-keys';
import { FORM_ZOD_OPTIONS, markServerIssues, pickDirty } from '@/lib/forms';
import { VENDOR_OPTIONS } from '@/lib/labels';
import { useLocations } from '../locations/use-locations';
import { useShop } from '../shops/shop-context';
import { savePrinterError } from './printer-rules';
import { useRefreshPrinters } from './use-printers';

const GENERAL_FIELDS = ['name', 'vendor', 'model', 'locationId', 'maxPages', 'maxCopies'] as const;

/**
 * A printer's name, brand, model, location and limits (D-117). Only what changed is sent. Turning it on and off
 * is the switch's job, prices have their own dialog, and linking its own: one thing per dialog.
 */
export function EditPrinterDialog({ printer, open, onOpenChange }: { printer: PrinterResponse; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[600px]">
        <DialogHeader>
          <DialogTitle>Edit printer</DialogTitle>
          <DialogDescription>How customers and your staff recognize {printer.name}, and how much one order can print.</DialogDescription>
        </DialogHeader>
        {open ? <EditPrinterForm printer={printer} onDone={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function EditPrinterForm({ printer, onDone }: { printer: PrinterResponse; onDone: () => void }) {
  const { tenantId } = useShop();
  const api = useApi();
  const queryClient = useQueryClient();
  const refresh = useRefreshPrinters(tenantId);
  const locations = useLocations(tenantId);

  const form = useForm({
    resolver: zodResolver(PrinterPatchBody, FORM_ZOD_OPTIONS),
    defaultValues: {
      name: printer.name,
      vendor: printer.vendor,
      model: printer.model,
      locationId: printer.location.id,
      maxPages: printer.maxPages,
      maxCopies: printer.maxCopies,
    },
  });

  const save = useMutation({
    mutationFn: (body: PrinterPatchBody) => api('updatePrinter', { params: { tenantId, printerId: printer.id }, body }),
    onSuccess: async (updated) => {
      queryClient.setQueryData(queryKeys.printer(tenantId, printer.id), updated);
      await refresh();
      toast.success(`${updated.name} saved.`);
      onDone();
    },
    onError: (error) => {
      if (isApiRequestError(error) && markServerIssues(error.issues, GENERAL_FIELDS, form.setError)) return;
      toast.error(errorText(error, savePrinterError));
    },
  });

  const locationOptions = (locations.data ?? [printer.location]).map((location) => ({ value: location.id, label: location.name }));

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit((values) => save.mutate(pickDirty(values, form.formState.dirtyFields)))} className="grid gap-4">
        <TextField control={form.control} name="name" label="Name customers will see" autoComplete="off" />
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField control={form.control} name="vendor" label="Brand" options={VENDOR_OPTIONS} />
          <TextField control={form.control} name="model" label="Model" nullable placeholder="Optional" autoComplete="off" />
        </div>
        <SelectField
          control={form.control}
          name="locationId"
          label="Location"
          options={locationOptions}
          description={printer.agent ? `Its connector, ${printer.agent.name}, must be in the same location.` : undefined}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <NumberField
            control={form.control}
            name="maxPages"
            label="Most pages in one file"
            min={SHOP_SETTING_BOUNDS.maxPages.min}
            max={SHOP_SETTING_BOUNDS.maxPages.max}
          />
          <NumberField
            control={form.control}
            name="maxCopies"
            label="Most copies in one order"
            min={SHOP_SETTING_BOUNDS.maxCopies.min}
            max={SHOP_SETTING_BOUNDS.maxCopies.max}
          />
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onDone} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" disabled={!form.formState.isDirty || save.isPending}>
            {save.isPending ? 'Saving…' : 'Save changes'}
          </Button>
        </DialogFooter>
      </form>
    </Form>
  );
}
