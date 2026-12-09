import { RequireSession } from '@/features/shops/require-session';
import { ShopPicker } from '@/features/shops/shop-picker';

export default function HomePage() {
  return (
    <RequireSession>
      <ShopPicker />
    </RequireSession>
  );
}
