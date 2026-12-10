import type { Metadata } from 'next';
import { LocationsPage } from '@/features/locations/locations-page';

export const metadata: Metadata = { title: 'Locations' };

export default function ShopLocationsPage() {
  return <LocationsPage />;
}
