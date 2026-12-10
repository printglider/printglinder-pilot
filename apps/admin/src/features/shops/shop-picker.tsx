'use client';

import { ChevronRightIcon } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { CenteredPanel } from '@/components/app/centered-panel';
import { ErrorAlert } from '@/components/app/error-alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { isApiRequestError } from '@/lib/api/client';
import { useAdminSession } from '@/lib/auth';
import { ROLE_LABEL } from '@/lib/labels';
import { shopPath } from '@/lib/routes';
import { useMe } from './use-me';

/** Home: a person with one shop goes straight to it; with several, they choose (D-138). */
export function ShopPicker() {
  const me = useMe();
  const router = useRouter();
  const tenants = me.data?.tenants;
  const only = tenants?.length === 1 ? tenants[0] : undefined;

  useEffect(() => {
    if (only) router.replace(shopPath(only.id));
  }, [only, router]);

  if (me.isError) return <MeError error={me.error} onRetry={() => void me.refetch()} />;

  if (!tenants || only) {
    return (
      <CenteredPanel title="Choose a shop">
        <Skeleton className="h-12 w-full" />
      </CenteredPanel>
    );
  }

  return (
    <CenteredPanel title="Choose a shop" description={tenants.length > 0 ? 'Your login can manage these shops.' : undefined}>
      {tenants.length === 0 ? (
        <p className="text-sm">Your login isn&apos;t a member of any shop yet. Ask the shop&apos;s owner to invite you.</p>
      ) : null}
      {tenants.length > 0 ? (
        <ul className="border-border border-t">
          {tenants.map((tenant) => (
            <li key={tenant.id} className="border-hairline border-b">
              <Link href={shopPath(tenant.id)} className="group flex min-h-14 items-center justify-between gap-3 py-2.5">
                <span className="grid min-w-0">
                  <span className="group-hover:text-primary truncate font-semibold">{tenant.name}</span>
                  <span className="text-muted-foreground text-[13px]">{ROLE_LABEL[tenant.role]}</span>
                </span>
                <ChevronRightIcon className="text-muted-foreground size-4 shrink-0" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      <SignOutButton />
    </CenteredPanel>
  );
}

/** GET /admin/me failed: 403 NO_ACCOUNT has its own message; anything else can be retried. A 401 already signed out. */
export function MeError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const noAccount = isApiRequestError(error) && error.code === 'NO_ACCOUNT';
  return (
    <CenteredPanel title={noAccount ? 'No PrintGlider account' : 'Choose a shop'}>
      <ErrorAlert error={error} {...(noAccount ? {} : { onRetry })} />
      <SignOutButton />
    </CenteredPanel>
  );
}

export function SignOutButton() {
  const { signOut } = useAdminSession();
  return (
    <Button variant="ghost" className="justify-self-start" onClick={signOut}>
      Sign out
    </Button>
  );
}
