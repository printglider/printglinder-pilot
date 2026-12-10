'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import type { PriceListBody, PrinterResponse } from '@selfprint/api-contract';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { OWNER_ONLY_TEXT } from '@/components/app/owner-only';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useApi } from '@/lib/api/api-provider';
import { errorText } from '@/lib/api/error-messages';
import { queryKeys } from '@/lib/api/query-keys';
import { COLOR_MODE_LABEL, PAPER_SIZE_LABEL } from '@/lib/labels';
import { useCanManage, useShop } from '../shops/shop-context';
import { PRICE_BOUNDS, PriceForm, priceFormFrom, priceListBodyFrom } from './prices';
import { printerPathError } from './printer-rules';
import { useRefreshPrinters } from './use-printers';

/** The whole price list and the minimum order, saved together (PUT …/prices, D-120). */
export function PricesCard({ printer }: { printer: PrinterResponse }) {
  const { tenantId } = useShop();
  const canManage = useCanManage();
  const api = useApi();
  const queryClient = useQueryClient();
  const refresh = useRefreshPrinters(tenantId);
  const form = useForm<PriceForm>({ resolver: zodResolver(PriceForm), values: priceFormFrom(printer) });

  const save = useMutation({
    mutationFn: (body: PriceListBody) => api('setPrinterPrices', { params: { tenantId, printerId: printer.id }, body }),
    onSuccess: async (updated) => {
      queryClient.setQueryData(queryKeys.printer(tenantId, printer.id), updated);
      await refresh();
      toast.success('Prices saved.');
    },
    onError: (error) => toast.error(errorText(error, printerPathError)),
  });

  const submit = form.handleSubmit((values) => {
    const body = priceListBodyFrom(values);
    if (body) save.mutate(body);
    else toast.error("Some fields aren't valid. Check them and try again.");
  });

  const rows = form.watch('rows');
  const rowsError = form.formState.errors.rows?.message ?? form.formState.errors.rows?.root?.message;
  const disabled = !canManage;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Prices</CardTitle>
        <CardDescription>
          Price per printed side, in dollars. Untick what you don&apos;t offer. Orders already paid keep their price.
        </CardDescription>
      </CardHeader>
      <Form {...form}>
        <form onSubmit={submit} className="grid gap-6">
          <CardContent className="grid gap-4">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-24">Offered</TableHead>
                  <TableHead>Paper</TableHead>
                  <TableHead>Color</TableHead>
                  <TableHead className="w-40 text-right">Per side ($)</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row, i) => {
                  const label = `${PAPER_SIZE_LABEL[row.paperSize]}, ${COLOR_MODE_LABEL[row.colorMode]}`;
                  return (
                    <TableRow key={`${row.paperSize}-${row.colorMode}`}>
                      <TableCell>
                        <FormField
                          control={form.control}
                          name={`rows.${i}.offered`}
                          render={({ field }) => (
                            <Checkbox
                              checked={field.value}
                              onCheckedChange={(checked) => field.onChange(checked === true)}
                              disabled={disabled}
                              aria-label={`Offer ${label}`}
                            />
                          )}
                        />
                      </TableCell>
                      <TableCell>{PAPER_SIZE_LABEL[row.paperSize]}</TableCell>
                      <TableCell>{COLOR_MODE_LABEL[row.colorMode]}</TableCell>
                      <TableCell>
                        <FormField
                          control={form.control}
                          name={`rows.${i}.price`}
                          render={({ field }) => (
                            <FormItem>
                              <FormControl>
                                <Input
                                  {...field}
                                  inputMode="decimal"
                                  className="text-right tabular-nums"
                                  placeholder="0.15"
                                  disabled={disabled || !row.offered}
                                  aria-label={`Price per side, ${label}`}
                                />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            {rowsError ? <p className="text-destructive text-sm">{rowsError}</p> : null}
            <FormField
              control={form.control}
              name="minimumOrder"
              render={({ field }) => (
                <FormItem className="max-w-xs">
                  <FormLabel>Minimum order ($)</FormLabel>
                  <FormControl>
                    <Input {...field} inputMode="decimal" className="tabular-nums" disabled={disabled} />
                  </FormControl>
                  <p className="text-muted-foreground text-sm">
                    Orders below this amount are charged this amount. {PRICE_BOUNDS.minimumOrder.text}
                  </p>
                  <FormMessage />
                </FormItem>
              )}
            />
          </CardContent>
          <CardFooter className="justify-end">
            {canManage ? (
              <Button type="submit" disabled={!form.formState.isDirty || save.isPending}>
                {save.isPending ? 'Saving…' : 'Save prices'}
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
