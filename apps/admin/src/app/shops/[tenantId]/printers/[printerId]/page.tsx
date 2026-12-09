import type { Metadata } from 'next';
import { PrinterPage } from '@/features/printers/printer-page';

export const metadata: Metadata = { title: 'Printer' };

export default async function ShopPrinterPage({ params }: PageProps<'/shops/[tenantId]/printers/[printerId]'>) {
  const { printerId } = await params;
  return <PrinterPage printerId={printerId} />;
}
