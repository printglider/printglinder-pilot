import type { Metadata } from 'next';
import { PrintersPage } from '@/features/printers/printers-page';

export const metadata: Metadata = { title: 'Locations & printers' };

export default function ShopPrintersPage() {
  return <PrintersPage />;
}
