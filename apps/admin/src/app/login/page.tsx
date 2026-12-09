import type { Metadata } from 'next';
import { Suspense } from 'react';
import { LoginScreen } from '@/features/shops/login-screen';

export const metadata: Metadata = { title: 'Sign in' };

export default function LoginPage() {
  // useSearchParams (the `next` path) needs a Suspense boundary to render on the server.
  return (
    <Suspense>
      <LoginScreen />
    </Suspense>
  );
}
