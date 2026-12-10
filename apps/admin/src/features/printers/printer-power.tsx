'use client';

import type { PrinterResponse } from '@selfprint/api-contract';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog, ConsequenceList } from '@/components/app/confirm-dialog';
import { OwnerOnly } from '@/components/app/owner-only';
import { Switch } from '@/components/ui/switch';
import { useApi } from '@/lib/api/api-provider';
import { errorText } from '@/lib/api/error-messages';
import { queryKeys } from '@/lib/api/query-keys';
import { useCanManage, useShop } from '../shops/shop-context';
import { poweredOnText, savePrinterError } from './printer-rules';
import { useRefreshPrinters } from './use-printers';

export interface PrinterPower {
  /** What the switch shows: the state asked for while the request runs, then the saved one. */
  readonly enabled: boolean;
  readonly pending: boolean;
  /** Turning on is direct; turning off asks first. */
  readonly request: (enabled: boolean) => void;
  /** The confirmation to turn off. PrinterPowerSwitch renders it: other controls that call `request` sit beside a switch. */
  readonly dialogs: ReactNode;
}

/**
 * Turning a printer on and off (PATCH enabled, D-131), one logic for the switch, the menus and the test page:
 * turning off asks first and offers Undo; turning on says whether it takes orders now, or what it still needs.
 * When it still needs prices, the toast offers `onAddPrices`: the caller's prices dialog. Only the OWNER changes
 * it (D-115); the API checks too.
 */
export function usePrinterPower(printer: PrinterResponse, { onAddPrices }: { onAddPrices?: () => void } = {}): PrinterPower {
  const { tenantId } = useShop();
  const canManage = useCanManage();
  const api = useApi();
  const queryClient = useQueryClient();
  const refresh = useRefreshPrinters(tenantId);
  const [confirmOff, setConfirmOff] = useState(false);

  const power = useMutation({
    mutationFn: (enabled: boolean) => api('updatePrinter', { params: { tenantId, printerId: printer.id }, body: { enabled } }),
    onSuccess: async (updated, enabled) => {
      queryClient.setQueryData(queryKeys.printer(tenantId, printer.id), updated);
      await refresh();
      if (!enabled) {
        toast.success(`${updated.name} is off.`, { action: { label: 'Undo', onClick: () => power.mutate(true) } });
        return;
      }
      const said = poweredOnText(updated);
      toast.success(said.text, said.fix === 'prices' && onAddPrices ? { action: { label: 'Add prices', onClick: onAddPrices } } : undefined);
    },
    onError: (error) => toast.error(errorText(error, savePrinterError)),
  });

  const request = (enabled: boolean) => {
    if (!canManage || power.isPending) return;
    if (enabled) power.mutate(true);
    else setConfirmOff(true);
  };

  const dialogs = (
    <ConfirmDialog
      open={confirmOff}
      onOpenChange={setConfirmOff}
      title={`Turn off ${printer.name}?`}
      description="Customers who scan its QR code will see that it isn't taking orders."
      confirmLabel="Turn off"
      onConfirm={() => power.mutateAsync(false)}
    >
      <ConsequenceList items={['Nobody is charged for a printer that is off.', 'You can turn it back on at any time.']} />
    </ConfirmDialog>
  );

  return { enabled: power.isPending && power.variables !== undefined ? power.variables : printer.enabled, pending: power.isPending, request, dialogs };
}

/** The on/off switch of a printer, with its dialogs. STAFF sees it disabled, with who can change it. */
export function PrinterPowerSwitch({ printer, power, label }: { printer: PrinterResponse; power: PrinterPower; label?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <OwnerOnly>
        {(allowed) => (
          <Switch
            checked={power.enabled}
            onCheckedChange={power.request}
            disabled={!allowed || power.pending}
            aria-label={`${printer.name} takes orders`}
          />
        )}
      </OwnerOnly>
      {label ? <span className="min-w-6 font-semibold">{power.enabled ? 'On' : 'Off'}</span> : null}
      {power.dialogs}
    </span>
  );
}
