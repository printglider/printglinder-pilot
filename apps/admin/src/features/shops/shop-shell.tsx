'use client';

import type { AdminMeResponse } from '@selfprint/api-contract';
import { CableIcon, LayoutDashboardIcon, ChevronsUpDownIcon, LogOutIcon, PrinterIcon, SettingsIcon, type LucideIcon } from 'lucide-react';
import type { Route } from 'next';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { CenteredCard } from '@/components/app/centered-card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { useAdminSession } from '@/lib/auth';
import { API_URL } from '@/lib/config';
import { ROLE_LABEL } from '@/lib/labels';
import { connectorsPath, printersPath, settingsPath, shopPath } from '@/lib/routes';
import { cn } from '@/lib/utils';
import { attentionTotal, useAttention } from '../attention/use-attention';
import { RequireSession } from './require-session';
import { ShopContext, type CurrentShop } from './shop-context';
import { MeError } from './shop-picker';
import { useMe } from './use-me';

/**
 * Every page of a shop (/shops/:tenantId/…, D-138): signed in, a member of the shop in the URL, and inside the
 * frame with the menu. A shop that isn't in /admin/me gets the same answer as one that doesn't exist (D-112).
 */
export function ShopShell({ tenantId, children }: { tenantId: string; children: ReactNode }) {
  return (
    <RequireSession>
      <ShopGate tenantId={tenantId}>{children}</ShopGate>
    </RequireSession>
  );
}

function ShopGate({ tenantId, children }: { tenantId: string; children: ReactNode }) {
  const me = useMe();
  const shop = useMemo<CurrentShop | null>(() => {
    const tenant = me.data?.tenants.find((t) => t.id === tenantId);
    return tenant ? { tenantId: tenant.id, name: tenant.name, role: tenant.role } : null;
  }, [me.data, tenantId]);

  if (me.isError) return <MeError error={me.error} onRetry={() => void me.refetch()} />;
  if (!me.data) {
    return (
      <div className="grid min-h-dvh place-items-center p-8">
        <Skeleton className="h-40 w-full max-w-3xl" />
      </div>
    );
  }
  if (!shop) {
    return (
      <CenteredCard title="Shop not found" description="This shop doesn't exist or you don't have access to it.">
        <Button asChild variant="outline">
          <Link href="/">Back to your shops</Link>
        </Button>
      </CenteredCard>
    );
  }

  return (
    <ShopContext.Provider value={shop}>
      <AppFrame me={me.data} shop={shop}>
        {children}
      </AppFrame>
    </ShopContext.Provider>
  );
}

interface NavItem {
  readonly href: Route;
  readonly label: string;
  readonly icon: LucideIcon;
  /** The home of the shop is only active on itself and on order pages, not on every nested page. */
  readonly exact?: boolean;
}

function AppFrame({ me, shop, children }: { me: AdminMeResponse; shop: CurrentShop; children: ReactNode }) {
  const pathname = usePathname();
  const attention = useAttention(shop.tenantId);
  const pending = attention.data ? attentionTotal(attention.data) : 0;

  const items: NavItem[] = [
    { href: shopPath(shop.tenantId), label: 'Dashboard', icon: LayoutDashboardIcon, exact: true },
    { href: printersPath(shop.tenantId), label: 'Locations & Printers', icon: PrinterIcon },
    { href: connectorsPath(shop.tenantId), label: 'Connectors', icon: CableIcon },
    { href: settingsPath(shop.tenantId), label: 'Company profile', icon: SettingsIcon },
  ];
  const isActive = (item: NavItem) =>
    item.exact ? pathname === item.href || pathname.startsWith(`${item.href}/orders`) : pathname.startsWith(item.href);

  return (
    <div className="min-h-dvh md:grid md:grid-cols-[16rem_1fr]">
      <aside className="bg-sidebar text-sidebar-foreground border-sidebar-border flex flex-col border-b md:sticky md:top-0 md:h-dvh md:border-r md:border-b-0 print:hidden">
        <div className="flex items-center gap-2 px-5 pt-5 pb-3">
          <span className="bg-sidebar-primary text-sidebar-primary-foreground grid size-8 place-items-center rounded-lg">
            <PrinterIcon className="size-4" aria-hidden />
          </span>
          <span className="text-lg font-semibold tracking-tight">PrintGlider</span>
        </div>
        <div className="px-3 pb-3">
          <ShopSwitcher me={me} shop={shop} />
        </div>
        <nav aria-label="Shop" className="flex gap-1 overflow-x-auto px-3 pb-3 md:grid md:overflow-visible">
          {items.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={isActive(item) ? 'page' : undefined}
              className={cn(
                'hover:bg-sidebar-accent flex shrink-0 items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium opacity-85 hover:opacity-100',
                isActive(item) && 'bg-sidebar-accent text-sidebar-accent-foreground border-sidebar-primary border-l-4 opacity-100',
              )}
            >
              <item.icon className="size-4" aria-hidden />
              {item.label}
              {item.exact && pending > 0 ? (
                <Badge variant="destructive" className="ml-auto" aria-label={`${pending} items`}>
                  {pending}
                </Badge>
              ) : null}
            </Link>
          ))}
        </nav>
        <div className="border-sidebar-border mt-auto grid gap-3 border-t p-4 text-xs">
          <SystemStatus />
          <AccountMenu email={me.user.email} />
        </div>
      </aside>
      <main className="mx-auto w-full max-w-6xl p-4 md:p-8">{children}</main>
    </div>
  );
}

/** Pilot: "Having problems? System status", like the footer of a shop admin. Green when the API answers /health. */
function SystemStatus() {
  const [up, setUp] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    const check = () =>
      fetch(`${API_URL}/health`)
        .then((r) => alive && setUp(r.ok))
        .catch(() => alive && setUp(false));
    void check();
    const timer = setInterval(check, 60_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);
  return (
    <div className="grid gap-1">
      <span className="opacity-70">Having problems?</span>
      <span className="flex items-center gap-2 font-medium">
        <span className={cn('size-2 rounded-full', up === null ? 'bg-gray-400' : up ? 'bg-emerald-400' : 'bg-red-500')} aria-hidden />
        System status: {up === null ? 'checking…' : up ? 'all systems working' : 'not answering'}
      </span>
    </div>
  );
}

function ShopSwitcher({ me, shop }: { me: AdminMeResponse; shop: CurrentShop }) {
  const router = useRouter();
  const heading = (
    <span className="grid text-left">
      <span className="truncate text-sm font-semibold">{shop.name}</span>
      <span className="text-xs opacity-70">{ROLE_LABEL[shop.role]}</span>
    </span>
  );
  if (me.tenants.length < 2) return <div className="bg-sidebar-accent rounded-md px-3 py-2">{heading}</div>;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className="hover:bg-sidebar-accent hover:text-sidebar-accent-foreground h-auto w-full justify-between gap-2 px-2 py-1.5" aria-label="Switch shop">
          {heading}
          <ChevronsUpDownIcon className="opacity-70" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60">
        <DropdownMenuLabel>Switch shop</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={shop.tenantId} onValueChange={(tenantId) => router.push(shopPath(tenantId))}>
          {me.tenants.map((tenant) => (
            <DropdownMenuRadioItem key={tenant.id} value={tenant.id}>
              <span className="truncate">{tenant.name}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function AccountMenu({ email }: { email: string }) {
  const { signOut } = useAdminSession();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground max-w-full justify-start truncate px-2 opacity-80">
          {email}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuLabel className="text-muted-foreground font-normal">Signed in as {email}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={signOut}>
          <LogOutIcon />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
