'use client';

import type { PrinterQrResponse, PrinterResponse } from '@selfprint/api-contract';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PrinterIcon, RefreshCwIcon } from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { ErrorAlert } from '@/components/app/error-alert';
import { OwnerOnly } from '@/components/app/owner-only';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useApi } from '@/lib/api/api-provider';
import { errorText } from '@/lib/api/error-messages';
import { queryKeys } from '@/lib/api/query-keys';
import { useShop } from '../shops/shop-context';
import { printerPathError } from './printer-rules';
import { useRefreshPrinters } from './use-printers';

/**
 * The printer's QR sticker (D-119, D-143): the API gives the signed URL, the admin draws the image with `qrcode` in
 * the browser and prints only the sticker. Asking again gives the same URL, so reprinting a lost sticker doesn't
 * invalidate the others; only "New QR" does.
 */
export function QrCard({ printer }: { printer: PrinterResponse }) {
  const { tenantId } = useShop();
  const api = useApi();
  const queryClient = useQueryClient();
  const refresh = useRefreshPrinters(tenantId);
  const qr = useQuery({
    queryKey: queryKeys.printerQr(tenantId, printer.id),
    queryFn: ({ signal }) => api('getPrinterQr', { params: { tenantId, printerId: printer.id }, signal }),
    staleTime: Infinity,
  });

  const reissue = useMutation({
    mutationFn: () => api('reissuePrinterQr', { params: { tenantId, printerId: printer.id } }),
    onSuccess: async (next) => {
      queryClient.setQueryData(queryKeys.printerQr(tenantId, printer.id), next);
      await refresh();
      toast.success('New QR ready. The old stickers no longer work: print and stick this one now.');
    },
    onError: (error) => toast.error(errorText(error, printerPathError)),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>QR sticker</CardTitle>
        <CardDescription>Customers scan it with their phone camera to print here. Print it once and stick it where they can see it.</CardDescription>
      </CardHeader>
      <CardContent className="grid justify-items-center gap-3">
        {qr.isError ? <ErrorAlert error={qr.error} describe={printerPathError} onRetry={() => void qr.refetch()} /> : null}
        {qr.isPending ? <Skeleton className="size-56" /> : null}
        {qr.data ? <Sticker qr={qr.data} printerName={printer.name} /> : null}
      </CardContent>
      <CardFooter className="flex flex-wrap justify-end gap-2">
        <OwnerOnly>
          {(allowed) =>
            allowed ? (
              <ConfirmDialog
                trigger={
                  <Button variant="outline" disabled={!qr.data}>
                    <RefreshCwIcon />
                    Replace QR
                  </Button>
                }
                title="Replace the QR of this printer?"
                description="Every sticker printed so far stops working at once. Print and stick the new one right away."
                confirmLabel="Replace QR"
                destructive
                onConfirm={() => reissue.mutateAsync()}
              />
            ) : (
              <Button variant="outline" disabled>
                <RefreshCwIcon />
                Replace QR
              </Button>
            )
          }
        </OwnerOnly>
        <Button onClick={() => window.print()} disabled={!qr.data}>
          <PrinterIcon />
          Print sticker
        </Button>
      </CardFooter>
    </Card>
  );
}

/** What goes on paper: the only part of the page that prints (`.print-area`, globals.css). */
function Sticker({ qr, printerName }: { qr: PrinterQrResponse; printerName: string }) {
  const [image, setImage] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    QRCode.toDataURL(qr.url, { errorCorrectionLevel: 'M', margin: 1, width: 600 })
      .then((dataUrl) => current && setImage(dataUrl))
      .catch(() => current && setImage(null));
    return () => {
      current = false;
    };
  }, [qr.url]);

  return (
    <figure className="print-area grid w-64 justify-items-center gap-2 rounded-lg border p-4 text-center print:w-[3.5in] print:border-2">
      <p className="text-lg font-semibold">Scan to print</p>
      {image ? (
        // A data: URL drawn in the browser; next/image adds nothing here.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={image} alt={`QR code for ${printerName}`} className="aspect-square w-full" />
      ) : (
        <Skeleton className="aspect-square w-full" />
      )}
      <figcaption className="grid gap-0.5">
        <span className="font-medium">{printerName}</span>
        <span className="text-muted-foreground text-xs">PrintGlider · version {qr.qrVersion}</span>
      </figcaption>
    </figure>
  );
}
