'use client';

import type { Route } from 'next';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { CenteredPanel } from '@/components/app/centered-panel';
import { safeNextPath, SignInScreen, useAdminSession } from '@/lib/auth';

/** /login?next=/shops/…: after signing in, back to the page that asked for it, but only inside this app. */
export function LoginScreen() {
  const { status } = useAdminSession();
  const router = useRouter();
  const next = safeNextPath(useSearchParams().get('next')) as Route;

  useEffect(() => {
    if (status === 'signed-in') router.replace(next);
  }, [status, router, next]);

  return (
    <CenteredPanel title="Sign in to PrintGlider">
      <SignInScreen onSignedIn={() => router.replace(next)} />
    </CenteredPanel>
  );
}
