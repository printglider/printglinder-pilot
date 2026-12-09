import type { Metadata } from 'next';
import { OrderPage } from '@/features/orders/order-page';

export const metadata: Metadata = { title: 'Order' };

export default async function ShopOrderPage({ params }: PageProps<'/shops/[tenantId]/orders/[orderId]'>) {
  const { orderId } = await params;
  return <OrderPage orderId={orderId} />;
}
