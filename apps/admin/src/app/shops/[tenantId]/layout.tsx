import { ShopShell } from '@/features/shops/shop-shell';

export default async function ShopLayout({ children, params }: LayoutProps<'/shops/[tenantId]'>) {
  const { tenantId } = await params;
  return <ShopShell tenantId={tenantId}>{children}</ShopShell>;
}
