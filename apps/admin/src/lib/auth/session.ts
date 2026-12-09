'use client';

import { createContext, useContext } from 'react';

/**
 * What the admin needs from a login provider (D-137). The rest of the app only sees this:
 * pages ask `status`, the API client asks `getToken()` before every call, and a 401 calls `signOut()`.
 * - fake (today): the token is `fake-admin:<auth_provider_id>`, typed on the sign-in screen (D-111);
 * - Clerk (before production): `getToken` is Clerk's `getToken()`, a short-lived JWT; nothing else changes.
 */
export interface AdminSession {
  readonly status: 'loading' | 'signed-in' | 'signed-out';
  /** A fresh bearer token for the API, or null when signed out. */
  getToken(): Promise<string | null>;
  signOut(): void;
}

export const SessionContext = createContext<AdminSession | null>(null);

export function useAdminSession(): AdminSession {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useAdminSession must be used inside <AuthProvider>');
  return session;
}

/**
 * Where to go after signing in: only a path of this app. Anything else (another origin, `//evil.example`,
 * `/\evil.example`) goes home, so a crafted login link cannot send the person to another site.
 */
export function safeNextPath(next: string | null | undefined): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return '/';
  return next;
}
