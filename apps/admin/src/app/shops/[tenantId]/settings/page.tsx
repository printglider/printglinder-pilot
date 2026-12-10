import type { Metadata } from 'next';
import { SettingsPage } from '@/features/settings/settings-page';

export const metadata: Metadata = { title: 'Company profile' };

export default function ShopSettingsPage() {
  return <SettingsPage />;
}
