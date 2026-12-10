'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import type { PriceListBody, PrinterResponse } from '@selfprint/api-contract';
import { COLOR_MODES, PAPER_SIZES, type ColorMode, type PaperSize } from '@selfprint/domain';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm, useWatch, type Control } from 'react-hook-form';
import { toast } from 'sonner';
import { MoneyInput } from '@/components/app/money-input';
import { InkMark } from '@/components/art/glyphs';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useApi } from '@/lib/api/api-provider';
import { errorText } from '@/lib/api/error-messages';
import { queryKeys } from '@/lib/api/query-keys';
import { COLOR_MODE_LABEL, PAPER_SIZE_LABEL, paperSizeInches } from '@/lib/labels';
import { useShop } from '../shops/shop-context';
import { PRICE_BOUNDS, PriceForm, priceFormFrom, priceListBodyFrom } from './prices';
import { printerPathError, takesOrders } from './printer-rules';
import { useRefreshPrinters } from './use-printers';

/**
 * The whole price list and the minimum order, saved together (PUT …/prices, D-120), in a dialog: one row per paper
 * size, one column per color, each price with its own "offered" tick. Only the OWNER opens it (the API checks too).
 */
export function PricesDialog({ printer, open, onOpenChange }: { printer: PrinterResponse; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[600px]">
        <DialogHeader>
          <DialogTitle>{printer.prices.length === 0 ? 'Add prices' : 'Edit prices'}</DialogTitle>
          <DialogDescription>
            Per printed side. Untick what {printer.name} shouldn&apos;t offer. Orders already paid keep their price.
          </DialogDescription>
        </DialogHeader>
        {/* Mounted only while open: each time it opens, it starts from the prices saved now. */}
        {open ? <PricesForm printer={printer} onDone={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function PricesForm({ printer, onDone }: { printer: PrinterResponse; onDone: () => void }) {
  const { tenantId } = useShop();
  const api = useApi();
  const queryClient = useQueryClient();
  const refresh = useRefreshPrinters(tenantId);
  const defaults = priceFormFrom(printer);
  const form = useForm<PriceForm>({ resolver: zodResolver(PriceForm), defaultValues: defaults });
  const wasPriceless = printer.prices.length === 0;

  const save = useMutation({
    mutationFn: (body: PriceListBody) => api('setPrinterPrices', { params: { tenantId, printerId: printer.id }, body }),
    onSuccess: async (updated) => {
      queryClient.setQueryData(queryKeys.printer(tenantId, printer.id), updated);
      await refresh();
      toast.success(
        wasPriceless && takesOrders(updated)
          ? `Prices saved. ${updated.name} is ready for customers.`
          : 'Prices saved. Customers see them on their next scan.',
      );
      onDone();
    },
    onError: (error) => toast.error(errorText(error, printerPathError)),
  });

  const submit = form.handleSubmit((values) => {
    const body = priceListBodyFrom(values);
    if (body) save.mutate(body);
  });

  const rowIndex = (paperSize: PaperSize, colorMode: ColorMode) =>
    defaults.rows.findIndex((row) => row.paperSize === paperSize && row.colorMode === colorMode);
  const rowsError = form.formState.errors.rows?.message ?? form.formState.errors.rows?.root?.message;

  return (
    <Form {...form}>
      <form onSubmit={submit} noValidate className="grid gap-5">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-[30%]">Paper</TableHead>
              {COLOR_MODES.map((mode) => (
                <TableHead key={mode}>
                  <span className="inline-flex items-center gap-2">
                    <InkMark mode={mode} />
                    {COLOR_MODE_LABEL[mode]}
                  </span>
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {PAPER_SIZES.map((paper) => (
              <TableRow key={paper} className="hover:bg-transparent">
                <TableCell className="align-top">
                  <span className="block pt-2.5 font-semibold">{PAPER_SIZE_LABEL[paper]}</span>
                  <span className="text-muted-foreground block text-[13px]">{paperSizeInches(paper)}</span>
                </TableCell>
                {COLOR_MODES.map((mode) => (
                  <TableCell key={mode} className="align-top">
                    <PriceCell control={form.control} index={rowIndex(paper, mode)} label={`${PAPER_SIZE_LABEL[paper]}, ${COLOR_MODE_LABEL[mode]}`} />
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {rowsError ? (
          <p role="alert" className="text-destructive text-sm">
            {rowsError}
          </p>
        ) : null}
        <FormField
          control={form.control}
          name="minimumOrder"
          render={({ field }) => (
            <FormItem className="max-w-60">
              <FormLabel>Minimum order</FormLabel>
              <FormControl>
                <MoneyInput {...field} />
              </FormControl>
              <p className="text-muted-foreground text-[13px]">
                Smaller orders are charged this amount. 0 means no minimum. {PRICE_BOUNDS.minimumOrder.text}
              </p>
              <FormMessage />
            </FormItem>
          )}
        />
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onDone} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? 'Saving…' : 'Save prices'}
          </Button>
        </DialogFooter>
      </form>
    </Form>
  );
}

/** One price: its "offered" tick and its amount. Unticked, the amount is kept but not sent. */
function PriceCell({ control, index, label }: { control: Control<PriceForm>; index: number; label: string }) {
  const offered = useWatch({ control, name: `rows.${index}.offered` });
  return (
    <div className="flex items-start gap-3">
      <FormField
        control={control}
        name={`rows.${index}.offered`}
        render={({ field }) => (
          <Checkbox className="mt-[13px]" checked={field.value} onCheckedChange={(checked) => field.onChange(checked === true)} aria-label={`Offer ${label}`} />
        )}
      />
      <FormField
        control={control}
        name={`rows.${index}.price`}
        render={({ field }) => (
          <FormItem className="min-w-0 flex-1">
            <FormControl>
              <MoneyInput {...field} placeholder={offered ? '0.15' : 'Not offered'} disabled={!offered} aria-label={`Price per side, ${label}`} />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
    </div>
  );
}
