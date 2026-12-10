'use client';

import { ChevronRightIcon } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { CenteredCard } from '@/components/app/centered-card';
import { ErrorAlert } from '@/components/app/error-alert';
import { Badge } from '@/components/ui/badge';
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
      <CenteredCard title="Choose a shop">
        <Skeleton className="h-12 w-full" />
      </CenteredCard>
    );
  }

  return (
    <CenteredCard title="Choose a shop" description={tenants.length > 0 ? 'Your login can manage these shops.' : undefined}>
      {tenants.length === 0 ? (
        <p className="text-sm">Your login isn&apos;t a member of any shop yet. Ask the shop&apos;s owner to invite you.</p>
      ) : null}
      <ul className="grid gap-2">
        {tenants.map((tenant) => (
          <li key={tenant.id}>
            <Link
              href={shopPath(tenant.id)}
              className="hover:bg-accent flex items-center justify-between gap-3 rounded-md border px-4 py-3 text-sm font-medium"
            >
              <span>{tenant.name}</span>
              <span className="flex items-center gap-2">
                <Badge variant="secondary">{ROLE_LABEL[tenant.role]}</Badge>
                <ChevronRightIcon className="text-muted-foreground size-4" />
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <SignOutButton />
    </CenteredCard>
  );
}

/** GET /admin/me failed: 403 NO_ACCOUNT has its own message; anything else can be retried. A 401 already signed out. */
export function MeError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const noAccount = isApiRequestError(error) && error.code === 'NO_ACCOUNT';
  return (
    <CenteredCard title={noAccount ? 'No PrintGlider account' : 'Choose a shop'}>
      <ErrorAlert error={error} {...(noAccount ? {} : { onRetry })} />
      <SignOutButton />
    </CenteredCard>
  );
}

export function SignOutButton() {
  const { signOut } = useAdminSession();
  return (
    <Button variant="outline" onClick={signOut}>
      Sign out
    </Button>
  );
}
