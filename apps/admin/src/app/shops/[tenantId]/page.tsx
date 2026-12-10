import type { Metadata } from 'next';
import { OverviewPage } from '@/features/attention/overview-page';

export const metadata: Metadata = { title: 'Overview' };

export default function ShopHomePage() {
  return <OverviewPage />;
}
