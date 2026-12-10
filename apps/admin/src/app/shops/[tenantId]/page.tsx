import type { Metadata } from 'next';
import { AttentionPage } from '@/features/attention/attention-page';

export const metadata: Metadata = { title: 'Dashboard' };

export default function ShopHomePage() {
  return <AttentionPage />;
}
