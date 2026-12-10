'use client';

import type { PrinterQrResponse, PrinterResponse } from '@selfprint/api-contract';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DownloadIcon, PrinterIcon, RefreshCwIcon } from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { ErrorAlert } from '@/components/app/error-alert';
import { OwnerOnly } from '@/components/app/owner-only';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { useApi } from '@/lib/api/api-provider';
import { errorText } from '@/lib/api/error-messages';
import { queryKeys } from '@/lib/api/query-keys';
import { cn } from '@/lib/utils';
import { useShop } from '../shops/shop-context';
import { printerPathError } from './printer-rules';
import { useRefreshPrinters } from './use-printers';

/**
 * The printer's QR sticker (D-119, D-143): the API gives the signed URL and the admin draws the image in the
 * browser. Asking again gives the same URL, so printing a lost sticker again doesn't stop the others; only
 * reissuing does.
 */
export function usePrinterQr(printer: Pick<PrinterResponse, 'id'>, enabled = true) {
  const { tenantId } = useShop();
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.printerQr(tenantId, printer.id),
    queryFn: ({ signal }) => api('getPrinterQr', { params: { tenantId, printerId: printer.id }, signal }),
    staleTime: Infinity,
    enabled,
  });
}

/** The QR as a PNG data URL, drawn in the browser. Null while it is drawn or if it can't be. */
function useQrImage(url: string | undefined): string | null {
  const [image, setImage] = useState<string | null>(null);
  useEffect(() => {
    if (!url) return;
    let current = true;
    QRCode.toDataURL(url, { errorCorrectionLevel: 'M', margin: 1, width: 600 })
      .then((dataUrl) => current && setImage(dataUrl))
      .catch(() => current && setImage(null));
    return () => {
      current = false;
    };
  }, [url]);
  return url ? image : null;
}

/** A file name a shop recognizes: "printglider-qr-front-desk-v2.png". */
const stickerFileName = (name: string, version: number) =>
  `printglider-qr-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'printer'}-v${version}.png`;

/**
 * The sticker as it is printed: "Scan to print", the code, the printer's name. `printable` marks the one copy the
 * browser prints (`.print-area`, globals.css); a page shows at most one printable sticker at a time.
 */
function Sticker({ qr, image, name, printable, small }: { qr: PrinterQrResponse; image: string | null; name: string; printable?: boolean; small?: boolean }) {
  return (
    <figure
      className={cn(
        'paper-sheet grid justify-items-center gap-2 text-center',
        small ? 'w-[132px] p-2.5' : 'w-64 p-4',
        printable && 'print-area print:w-[3.5in] print:shadow-none',
      )}
    >
      <p className={cn('font-semibold', small ? 'text-[11px]' : 'text-lg')}>Scan to print</p>
      {image ? (
        // A data: URL drawn in the browser; next/image adds nothing here.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={image} alt={`QR code for ${name}`} className="aspect-square w-full" />
      ) : (
        <Skeleton className="aspect-square w-full" />
      )}
      <figcaption className="grid gap-0.5">
        <span className={cn('font-semibold', small && 'text-[11px]')}>{name}</span>
        {small ? null : <span className="text-muted-foreground text-xs">PrintGlider · version {qr.qrVersion}</span>}
      </figcaption>
    </figure>
  );
}

/** The sticker at full size, to print at 100% or download as a PNG. */
export function QrStickerDialog({
  printer,
  open,
  onOpenChange,
  onReissue,
}: {
  printer: PrinterResponse;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Shows "Reissue…" to owners: a list has no other place for it. */
  onReissue?: () => void;
}) {
  // A list has a dialog per printer: the QR is asked for only when one opens.
  const qr = usePrinterQr(printer, open);
  const image = useQrImage(open ? qr.data?.url : undefined);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>QR sticker for {printer.name}</DialogTitle>
          <DialogDescription>
            Print it at 100% on Letter paper and stick it where customers can see it.{qr.data ? ` Version ${qr.data.qrVersion}.` : ''}
          </DialogDescription>
        </DialogHeader>
        <div className="grid justify-items-center py-2">
          {qr.isError ? <ErrorAlert error={qr.error} describe={printerPathError} onRetry={() => void qr.refetch()} /> : null}
          {qr.isPending && open ? <Skeleton className="size-64" /> : null}
          {qr.data && open ? <Sticker qr={qr.data} image={image} name={printer.name} printable /> : null}
        </div>
        <DialogFooter>
          {onReissue ? (
            <OwnerOnly>
              {(allowed) => (
                <Button variant="ghost" className="sm:mr-auto" disabled={!allowed} onClick={onReissue}>
                  <RefreshCwIcon aria-hidden />
                  Reissue…
                </Button>
              )}
            </OwnerOnly>
          ) : null}
          <Button asChild variant="outline" className={cn(!image && 'pointer-events-none opacity-45')}>
            <a href={image ?? undefined} download={qr.data ? stickerFileName(printer.name, qr.data.qrVersion) : undefined} aria-disabled={!image}>
              <DownloadIcon aria-hidden />
              Download PNG
            </a>
          </Button>
          <Button onClick={() => window.print()} disabled={!image}>
            <PrinterIcon aria-hidden />
            Print
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The sticker small, on the printer's page. Not printable: the dialog prints it. */
export function QrPreview({ printer }: { printer: PrinterResponse }) {
  const qr = usePrinterQr(printer);
  const image = useQrImage(qr.data?.url);
  if (qr.isError) return <ErrorAlert error={qr.error} describe={printerPathError} onRetry={() => void qr.refetch()} />;
  if (!qr.data) return <Skeleton className="h-[170px] w-[132px]" />;
  return <Sticker qr={qr.data} image={image} name={printer.name} small />;
}

/**
 * Reissue the QR (D-119): every sticker printed so far stops working at once. Confirmed in red; afterwards the
 * new sticker opens, ready to print.
 */
export function ReissueQrDialog({
  printer,
  open,
  onOpenChange,
  onReissued,
}: {
  printer: PrinterResponse;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onReissued: () => void;
}) {
  const { tenantId } = useShop();
  const api = useApi();
  const queryClient = useQueryClient();
  const refresh = useRefreshPrinters(tenantId);
  const reissue = useMutation({
    mutationFn: () => api('reissuePrinterQr', { params: { tenantId, printerId: printer.id } }),
    onSuccess: async (next) => {
      queryClient.setQueryData(queryKeys.printerQr(tenantId, printer.id), next);
      await refresh();
      toast.success('New QR code ready. The old stickers no longer work: print and stick this one now.');
      onReissued();
    },
    onError: (error) => toast.error(errorText(error, printerPathError)),
  });
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Reissue the QR code of ${printer.name}?`}
      description="Every sticker printed so far stops working at once. Print and stick the new one right away."
      confirmLabel="Reissue QR code"
      destructive
      onConfirm={() => reissue.mutateAsync()}
    />
  );
}
