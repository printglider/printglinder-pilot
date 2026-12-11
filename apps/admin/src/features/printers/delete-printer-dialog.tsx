'use client';

import type { PrinterResponse } from '@selfprint/api-contract';
import { PendingDeleteDialog } from '@/components/app/pending-delete-dialog';
import { queryKeys } from '@/lib/api/query-keys';
import { useShop } from '../shops/shop-context';

/**
 * Delete a printer after typing its name (D-155). The core has no route for it yet: asked to the tech lead, with
 * its orders kept for History. `onDeleted` lets the printer's own page leave before the lists refresh.
 */
export function DeletePrinterDialog({
  printer,
  open,
  onOpenChange,
  onDeleted,
}: {
  printer: Pick<PrinterResponse, 'id' | 'name'>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted?: () => void;
}) {
  const { tenantId } = useShop();
  return (
    <PendingDeleteDialog
      kind="printer"
      params={{ tenantId, printerId: printer.id }}
      name={printer.name}
      description="It leaves your shop for good. This can't be undone."
      consequences={["Its QR sticker stops working: customers can't order on it.", 'The connector stops sending it orders.', 'Past orders stay in History.']}
      busyText="It has an order in progress. Try again when it's done."
      invalidate={[queryKeys.printers(tenantId), queryKeys.agents(tenantId), queryKeys.attention(tenantId)]}
      {...(onDeleted ? { onDeleted } : {})}
      open={open}
      onOpenChange={onOpenChange}
    />
  );
}
