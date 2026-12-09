import type { ComponentType, ReactNode } from 'react';
import { AUTH_PROVIDER, type AuthProviderName } from '../config';
import { FakeAuthProvider } from './fake-auth';
import { FakeSignIn } from './fake-sign-in';

/**
 * The login the admin uses, chosen by NEXT_PUBLIC_ADMIN_AUTH_PROVIDER (D-137). Only `fake` exists today.
 * Adding Clerk (D-111, docs/antes-de-produccion.md): `clerk` in AUTH_PROVIDERS, then a ClerkAuthProvider that
 * fills the same AdminSession (`getToken` from Clerk's `useAuth()`) and Clerk's <SignIn /> as its screen.
 * TypeScript asks for both here. No page changes.
 */
interface AuthImplementation {
  readonly AuthProvider: ComponentType<{ children: ReactNode }>;
  readonly SignInScreen: ComponentType<{ onSignedIn: () => void }>;
}

const IMPLEMENTATIONS: Record<AuthProviderName, AuthImplementation> = {
  fake: { AuthProvider: FakeAuthProvider, SignInScreen: FakeSignIn },
};

export const { AuthProvider, SignInScreen } = IMPLEMENTATIONS[AUTH_PROVIDER];
export { useAdminSession, safeNextPath, type AdminSession } from './session';
