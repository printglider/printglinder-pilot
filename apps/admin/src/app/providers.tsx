'use client';

import type { ReactNode } from 'react';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ApiProvider } from '@/lib/api/api-provider';
import { AuthProvider } from '@/lib/auth';

/** Everything a page needs from the browser: the login, the API and its cache, tooltips and toasts. */
export function Providers({ children }: { children: ReactNode }) {
  return (
    <AuthProvider>
      <ApiProvider>
        <TooltipProvider>
          {children}
          <Toaster position="bottom-right" richColors closeButton />
        </TooltipProvider>
      </ApiProvider>
    </AuthProvider>
  );
}
