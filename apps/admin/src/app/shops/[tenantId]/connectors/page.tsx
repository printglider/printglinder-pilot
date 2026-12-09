import type { Metadata } from 'next';
import { ConnectorsPage } from '@/features/connectors/connectors-page';

export const metadata: Metadata = { title: 'Connectors' };

export default function ShopConnectorsPage() {
  return <ConnectorsPage />;
}
