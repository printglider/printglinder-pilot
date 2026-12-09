'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { useAdminSession } from '@/lib/auth';
import { loginPath } from '@/lib/routes';

/** Pages behind the login: without a session, go to /login and come back here afterwards. */
export function RequireSession({ children }: { children: ReactNode }) {
  const { status } = useAdminSession();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (status === 'signed-out') router.replace(loginPath(pathname));
  }, [status, router, pathname]);

  if (status !== 'signed-in') {
    return (
      <p className="text-muted-foreground flex min-h-dvh items-center justify-center text-sm" role="status">
        Checking your session…
      </p>
    );
  }
  return children;
}
