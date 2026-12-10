'use client';

import type { AdminMeResponse } from '@selfprint/api-contract';
import { Building2Icon, ChevronsUpDownIcon, LogOutIcon, MapPinIcon, PlugIcon, PrinterIcon, ReceiptTextIcon, StoreIcon, type LucideIcon } from 'lucide-react';
import type { Route } from 'next';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { CenteredPanel } from '@/components/app/centered-panel';
import { StatusDot } from '@/components/app/status-dot';
import { BrandMark } from '@/components/art/glyphs';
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
import { connectorsPath, historyPath, locationsPath, printersPath, settingsPath, shopPath } from '@/lib/routes';
import { useNow } from '@/lib/use-now';
import { cn } from '@/lib/utils';
import { attentionTotal, useAttention } from '../attention/use-attention';
import { connectorsSummary } from '../connectors/connector-rules';
import { useAgents } from '../connectors/use-agents';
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
      <div className="grid min-h-dvh place-items-center p-8" aria-busy="true">
        <Skeleton className="h-40 w-full max-w-3xl" />
      </div>
    );
  }
  if (!shop) {
    return (
      <CenteredPanel title="Shop not found" description="This shop doesn't exist or you don't have access to it.">
        <Button asChild variant="outline">
          <Link href="/">Back to your shops</Link>
        </Button>
      </CenteredPanel>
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
  /** The overview is only active on itself and on order pages, not on every nested page. */
  readonly exact?: boolean;
}

function AppFrame({ me, shop, children }: { me: AdminMeResponse; shop: CurrentShop; children: ReactNode }) {
  const pathname = usePathname();
  const attention = useAttention(shop.tenantId);
  const pending = attention.data ? attentionTotal(attention.data) : 0;

  const items: NavItem[] = [
    { href: shopPath(shop.tenantId), label: 'Overview', icon: StoreIcon, exact: true },
    { href: historyPath(shop.tenantId), label: 'History', icon: ReceiptTextIcon },
    { href: locationsPath(shop.tenantId), label: 'Locations', icon: MapPinIcon },
    { href: printersPath(shop.tenantId), label: 'Printers', icon: PrinterIcon },
    { href: connectorsPath(shop.tenantId), label: 'Connectors', icon: PlugIcon },
    { href: settingsPath(shop.tenantId), label: 'Company profile', icon: Building2Icon },
  ];
  const isActive = (item: NavItem) =>
    item.exact ? pathname === item.href || pathname.startsWith(`${item.href}/orders`) : pathname.startsWith(item.href);

  return (
    <div className="min-h-dvh md:grid md:grid-cols-[232px_minmax(0,1fr)]">
      <aside className="bg-sidebar text-sidebar-foreground flex flex-col gap-5 px-3 pt-5 pb-4 md:sticky md:top-0 md:h-dvh md:gap-[22px] print:hidden">
        <div className="flex items-center gap-2.5 px-2">
          <BrandMark />
          <span className="title text-lg text-white">PrintGlider</span>
        </div>
        <ShopSwitcher me={me} shop={shop} />
        <nav aria-label="Shop" className="-mx-1 flex gap-0.5 overflow-x-auto px-1 md:mx-0 md:flex-col md:overflow-visible md:px-0">
          {items.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={isActive(item) ? 'page' : undefined}
              className={cn(
                'group hover:bg-sidebar-hover flex min-h-11 shrink-0 items-center gap-3 rounded-lg px-3 font-medium transition-colors hover:text-white',
                'aria-[current=page]:bg-sidebar-accent aria-[current=page]:font-semibold aria-[current=page]:text-white',
              )}
            >
              <item.icon className="group-aria-[current=page]:text-sidebar-primary size-5" strokeWidth={1.8} aria-hidden />
              <span className="whitespace-nowrap">{item.label}</span>
              {item.exact && pending > 0 ? (
                <span
                  className="bg-attention text-foreground ml-auto inline-flex h-[22px] min-w-6 items-center justify-center rounded-full px-[7px] text-[13px] font-bold"
                  aria-label={`${pending} ${pending === 1 ? 'needs' : 'need'} you`}
                >
                  {pending}
                </span>
              ) : null}
            </Link>
          ))}
        </nav>
        <div className="border-sidebar-border mt-auto grid gap-1 border-t px-2 pt-2.5 text-[13px]">
          <ConnectorsStatus tenantId={shop.tenantId} />
          <SystemStatus />
          <AccountMenu email={me.user.email} />
        </div>
      </aside>
      <main className="mx-auto flex w-full max-w-[1440px] min-w-0 flex-col gap-7 px-4 pt-6 pb-12 md:px-10 md:pt-8">{children}</main>
    </div>
  );
}

/** The connectors in one line at the foot of the menu, a link to their page: what makes orders print. */
function ConnectorsStatus({ tenantId }: { tenantId: string }) {
  const agents = useAgents(tenantId);
  const now = useNow(30_000);
  if (!agents.data) return null;
  const summary = connectorsSummary(agents.data, now);
  return (
    <Link href={connectorsPath(tenantId)} className="flex min-h-11 items-center gap-2 transition-colors hover:text-white">
      <StatusDot tone={summary.tone} live={summary.tone === 'ok'} />
      <span>{summary.text}</span>
    </Link>
  );
}

/**
 * Pilot: whether PrintGlider itself answers (/health, every minute). Silent while it does: the menu only speaks up
 * when the problem is not the shop's.
 */
function SystemStatus() {
  const [up, setUp] = useState(true);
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
  if (up) return null;
  return (
    <p role="status" className="flex min-h-11 items-center gap-2 text-white">
      <StatusDot tone="bad" />
      PrintGlider isn&apos;t answering. Retrying…
    </p>
  );
}

function ShopSwitcher({ me, shop }: { me: AdminMeResponse; shop: CurrentShop }) {
  const router = useRouter();
  const heading = (
    <span className="grid min-w-0 text-left">
      <span className="truncate text-sm font-semibold text-white">{shop.name}</span>
      <span className="text-sidebar-muted text-[13px] font-normal">{ROLE_LABEL[shop.role]}</span>
    </span>
  );
  if (me.tenants.length < 2) return <div className="px-2">{heading}</div>;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className="hover:bg-sidebar-hover h-auto w-full justify-between gap-2 px-2 py-1.5" aria-label="Switch shop">
          {heading}
          <ChevronsUpDownIcon className="text-sidebar-muted" />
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
        <button type="button" className="flex min-h-11 w-full min-w-0 items-center gap-2.5 rounded-lg text-left transition-colors hover:text-white">
          <span aria-hidden className="bg-sidebar-accent grid size-7 shrink-0 place-items-center rounded-full font-semibold text-white">
            {email.slice(0, 1).toUpperCase()}
          </span>
          <span className="truncate">{email}</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top">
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
