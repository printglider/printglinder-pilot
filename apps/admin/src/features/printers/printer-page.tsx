'use client';

import type { PrinterResponse } from '@selfprint/api-contract';
import { DownloadIcon, EllipsisIcon, LinkIcon, PencilIcon, PrinterIcon, QrCodeIcon, RefreshCwIcon, TagIcon, Trash2Icon, UnlinkIcon } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Breadcrumbs } from '@/components/app/breadcrumbs';
import { CopyButton } from '@/components/app/copy-button';
import { DetailItem, DetailList } from '@/components/app/detail-list';
import { ErrorAlert } from '@/components/app/error-alert';
import { PageSkeleton } from '@/components/app/loading';
import { OwnerOnly } from '@/components/app/owner-only';
import { PageHeader } from '@/components/app/page-header';
import { Section } from '@/components/app/section';
import { StatusIcon, StatusText } from '@/components/app/status-icon';
import { PrinterGlyph, printerShape } from '@/components/art/glyphs';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { countOf, formatDate, formatWhen } from '@/lib/format';
import { connectorPath, locationPath, printersPath } from '@/lib/routes';
import { useNow } from '@/lib/use-now';
import { useCanManage, useShop } from '../shops/shop-context';
import { DeletePrinterDialog } from './delete-printer-dialog';
import { EditPrinterDialog } from './edit-printer-dialog';
import { LinkPrinterDialog, UnlinkPrinterDialog } from './link-printer-dialog';
import { PriceSheets } from './price-sheets';
import { PricesDialog } from './prices-dialog';
import { PrinterPowerSwitch, usePrinterPower } from './printer-power';
import { PrinterReports } from './printer-reports';
import { printerModelText, printerPathError, printerReadiness, printerReports, pricesNote } from './printer-rules';
import { QrPreview, QrStickerDialog, ReissueQrDialog } from './qr-sticker';
import { TestPageDialog } from './test-page-dialog';
import { usePrinter } from './use-printers';

export function PrinterPage({ printerId }: { printerId: string }) {
  const { tenantId } = useShop();
  const printer = usePrinter(tenantId, printerId);

  if (printer.isPending) return <PageSkeleton />;
  if (printer.isError) {
    return (
      <>
        <PageHeader crumbs={<Breadcrumbs items={[{ href: printersPath(tenantId), label: 'Locations & printers' }]} current="Printer" />} title="Printer" />
        <ErrorAlert error={printer.error} describe={printerPathError} onRetry={() => void printer.refetch()} />
      </>
    );
  }
  return <PrinterView printer={printer.data} />;
}

type PageDialog = 'test' | 'edit' | 'prices' | 'qr' | 'reissue' | 'link' | 'unlink' | 'delete';

/**
 * One printer: its state and the switch at the top, its prices drawn on the paper they are for, its details and
 * its QR sticker side by side. Every change opens a dialog over the page (D-117, D-120, D-119, D-134).
 */
function PrinterView({ printer }: { printer: PrinterResponse }) {
  const { tenantId } = useShop();
  const canManage = useCanManage();
  const router = useRouter();
  const now = useNow(60_000);
  const [dialog, setDialog] = useState<PageDialog | null>(null);
  const power = usePrinterPower(printer, { onAddPrices: () => setDialog('prices') });
  const readiness = printerReadiness(printer);
  const reports = printerReports(printer.statusReasons);
  const model = printerModelText(printer);
  const hasPrices = printer.prices.length > 0;
  // A dialog that closes clears only itself: reissuing opens the new sticker as its confirmation closes.
  const openOnly = (which: PageDialog) => (open: boolean) => setDialog((current) => (open ? which : current === which ? null : current));

  const where = [model, printer.agent ? `${model ? 'on' : 'On'} ${printer.agent.name}` : ''].filter(Boolean).join(' ');

  return (
    <>
      <PageHeader
        crumbs={
          <Breadcrumbs items={[{ href: printersPath(tenantId), label: 'Printers' }]} current={printer.name} />
        }
        media={<PrinterGlyph tone={readiness.tone} shape={printerShape(printer.vendor)} size={64} live={readiness.group === 'ready'} />}
        title={printer.name}
        description={
          <span className="text-ink-soft flex flex-wrap items-center gap-x-3.5 gap-y-1">
            <strong className="text-foreground inline-flex items-center gap-2 font-semibold">
              <StatusIcon glyph={readiness.glyph} tone={readiness.tone} />
              {readiness.label}
            </strong>
            {where ? <span>{where}</span> : null}
          </span>
        }
        actions={
          <>
            <span className="border-border mr-1 flex items-center border-r pr-4">
              <PrinterPowerSwitch printer={printer} power={power} label />
            </span>
            <Button variant="outline" onClick={() => setDialog('test')}>
              <PrinterIcon aria-hidden />
              Print test page
            </Button>
            <OwnerOnly>
              {(allowed) => (
                <Button variant="outline" disabled={!allowed} onClick={() => setDialog('edit')}>
                  <PencilIcon aria-hidden />
                  Edit
                </Button>
              )}
            </OwnerOnly>
            {/* Not modal: its items open dialogs (printers-page.tsx). */}
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" aria-label={`More for ${printer.name}`}>
                  <EllipsisIcon aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-56">
                <DropdownMenuItem onSelect={() => setDialog('qr')}>
                  <QrCodeIcon aria-hidden />
                  Show QR sticker
                </DropdownMenuItem>
                {canManage ? (
                  <>
                    <DropdownMenuItem onSelect={() => setDialog('prices')}>
                      <TagIcon aria-hidden />
                      {hasPrices ? 'Edit prices' : 'Add prices'}
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setDialog('link')}>
                      <LinkIcon aria-hidden />
                      {printer.linked ? 'Change where it prints' : 'Link to a printer'}
                    </DropdownMenuItem>
                    {printer.ippUri ? (
                      <DropdownMenuItem onSelect={() => setDialog('unlink')}>
                        <UnlinkIcon aria-hidden />
                        Unlink…
                      </DropdownMenuItem>
                    ) : null}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onSelect={() => setDialog('reissue')}>
                      <RefreshCwIcon aria-hidden />
                      Reissue QR code…
                    </DropdownMenuItem>
                    <DropdownMenuItem variant="destructive" onSelect={() => setDialog('delete')}>
                      <Trash2Icon aria-hidden />
                      Delete printer…
                    </DropdownMenuItem>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      />

      <Section
        title="Prices"
        description={<span className={hasPrices ? undefined : 'text-warning-foreground'}>{pricesNote(printer)}</span>}
        actions={
          <OwnerOnly>
            {(allowed) => (
              <Button variant="outline" disabled={!allowed} onClick={() => setDialog('prices')}>
                <TagIcon aria-hidden />
                {hasPrices ? 'Edit prices' : 'Add prices'}
              </Button>
            )}
          </OwnerOnly>
        }
      >
        <PriceSheets prices={printer.prices} />
      </Section>

      <div className="flex flex-wrap items-start gap-x-14 gap-y-8">
        <Section title="Details" className="flex-[1_1_380px]">
          <DetailList>
            <DetailItem term="Status">
              <span className="grid gap-1.5">
                <StatusText
                  tone={readiness.tone}
                  glyph={readiness.glyph}
                  label={readiness.label}
                  // The reasons are listed one per line under it: the one-line version would say them twice.
                  detail={readiness.detailFromReasons ? undefined : readiness.detail}
                  detailIsWarning={readiness.detailIsWarning}
                />
                <PrinterReports reports={reports} className="text-[13px]" />
                {printer.statusChangedAt ? (
                  <span className="text-muted-foreground text-[13px]">Last change: {formatWhen(printer.statusChangedAt, now)}</span>
                ) : null}
              </span>
            </DetailItem>
            <DetailItem term="Connector">
              {printer.agent ? (
                <Link href={connectorPath(tenantId, printer.agent.id)} className="text-primary font-semibold underline-offset-4 hover:underline">
                  {printer.agent.name}
                </Link>
              ) : (
                <span className="text-muted-foreground">None yet</span>
              )}
            </DetailItem>
            <DetailItem term="Location">
              <Link href={locationPath(tenantId, printer.location.id)} className="text-primary font-semibold underline-offset-4 hover:underline">
                {printer.location.name}
              </Link>
            </DetailItem>
            <DetailItem term="Device address">
              {printer.ippUri ? (
                <>
                  <span className="font-mono text-[13px] break-all">{printer.ippUri}</span>
                  <CopyButton text={printer.ippUri} label="Copy device address" />
                  <OwnerOnly>
                    {(allowed) => (
                      <Button variant="outline" size="sm" disabled={!allowed} onClick={() => setDialog('link')}>
                        <LinkIcon aria-hidden />
                        {printer.linked ? 'Change' : 'Link it'}
                      </Button>
                    )}
                  </OwnerOnly>
                </>
              ) : (
                <>
                  <span className="text-muted-foreground">Not linked yet.</span>
                  <OwnerOnly>
                    {(allowed) => (
                      <Button variant="outline" size="sm" disabled={!allowed} onClick={() => setDialog('link')}>
                        <LinkIcon aria-hidden />
                        Link it
                      </Button>
                    )}
                  </OwnerOnly>
                </>
              )}
            </DetailItem>
            <DetailItem term="Limits">
              Up to {countOf(printer.maxPages, 'page', 'pages')} in one file and {countOf(printer.maxCopies, 'copy', 'copies')} in one order
            </DetailItem>
            <DetailItem term="Added">{formatDate(printer.createdAt)}</DetailItem>
          </DetailList>
        </Section>

        <Section title="QR sticker" className="flex-[1_1_380px]" actions={<span className="text-muted-foreground text-[13px]">Version {printer.qrVersion}</span>}>
          <div className="border-border flex flex-wrap items-start gap-x-7 gap-y-5 border-t pt-4">
            <QrPreview printer={printer} />
            <div className="grid flex-[1_1_220px] content-start gap-3">
              <p>Stick it on the printer where customers can see it. Scanning it opens the order page for {printer.name}.</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => setDialog('qr')}>
                  <DownloadIcon aria-hidden />
                  Print or download
                </Button>
                <OwnerOnly>
                  {(allowed) => (
                    <Button variant="ghost" disabled={!allowed} onClick={() => setDialog('reissue')}>
                      Reissue…
                    </Button>
                  )}
                </OwnerOnly>
              </div>
              <p className="text-muted-foreground text-[13px]">Reissue only if the sticker is lost or copied. The old one stops working.</p>
            </div>
          </div>
        </Section>
      </div>

      <TestPageDialog printer={printer} power={power} open={dialog === 'test'} onOpenChange={openOnly('test')} />
      <EditPrinterDialog printer={printer} open={dialog === 'edit'} onOpenChange={openOnly('edit')} />
      <PricesDialog printer={printer} open={dialog === 'prices'} onOpenChange={openOnly('prices')} />
      <QrStickerDialog printer={printer} open={dialog === 'qr'} onOpenChange={openOnly('qr')} onReissue={() => setDialog('reissue')} />
      <ReissueQrDialog printer={printer} open={dialog === 'reissue'} onOpenChange={openOnly('reissue')} onReissued={() => setDialog('qr')} />
      <LinkPrinterDialog printer={printer} open={dialog === 'link'} onOpenChange={openOnly('link')} />
      <UnlinkPrinterDialog printer={printer} open={dialog === 'unlink'} onOpenChange={openOnly('unlink')} />
      <DeletePrinterDialog
        printer={printer}
        open={dialog === 'delete'}
        onOpenChange={openOnly('delete')}
        onDeleted={() => router.replace(printersPath(tenantId))}
      />
    </>
  );
}
