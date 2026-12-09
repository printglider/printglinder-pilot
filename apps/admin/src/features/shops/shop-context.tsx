'use client';

import type { AdminRole } from '@selfprint/api-contract';
import { createContext, useContext } from 'react';

/** The shop in the URL, as /admin/me describes it for this person (D-112, D-115). */
export interface CurrentShop {
  readonly tenantId: string;
  readonly name: string;
  readonly role: AdminRole;
}

export const ShopContext = createContext<CurrentShop | null>(null);

export function useShop(): CurrentShop {
  const shop = useContext(ShopContext);
  if (!shop) throw new Error('useShop must be used inside a shop page');
  return shop;
}

/**
 * Whether this person may change the shop's setup (D-115): only the OWNER. The interface hides or disables the
 * controls for STAFF; the API's 403 OWNER_ONLY stays as the real guard.
 */
export function canManageSetup(role: AdminRole): boolean {
  return role === 'OWNER';
}

export function useCanManage(): boolean {
  return canManageSetup(useShop().role);
}
