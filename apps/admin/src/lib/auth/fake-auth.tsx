'use client';

import { useCallback, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { SessionContext, type AdminSession } from './session';

/**
 * The fake login of local development (D-111, D-137): the "token" is `fake-admin:<auth_provider_id>` and proves
 * nothing. The API only accepts it outside production. The id is kept in localStorage so a restart of
 * `next dev` keeps you signed in; it is not a secret.
 */

const STORAGE_KEY = 'selfprint:admin:fake-user';
const CHANGE_EVENT = 'selfprint:admin:fake-user-changed';

/** What an auth_provider_id may look like: no spaces or symbols that would break the header. */
export const FAKE_USER_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function fakeToken(userId: string): string {
  return `fake-admin:${userId}`;
}

function readUser(): string | null {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return value && FAKE_USER_PATTERN.test(value) ? value : null;
  } catch {
    return null;
  }
}

function writeUser(userId: string | null): void {
  try {
    if (userId) window.localStorage.setItem(STORAGE_KEY, userId);
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage blocked: the session lasts until reload.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('storage', onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener('storage', onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

/** `undefined` while rendering on the server: the browser decides after hydration. */
const UNKNOWN = undefined;

export function signInWithFakeUser(userId: string): void {
  if (!FAKE_USER_PATTERN.test(userId)) throw new Error('invalid fake user id');
  writeUser(userId);
}

export function FakeAuthProvider({ children }: { children: ReactNode }) {
  const user = useSyncExternalStore<string | null | undefined>(subscribe, readUser, () => UNKNOWN);

  const getToken = useCallback(async () => {
    const current = readUser();
    return current ? fakeToken(current) : null;
  }, []);
  const signOut = useCallback(() => writeUser(null), []);

  const session = useMemo<AdminSession>(
    () => ({ status: user === UNKNOWN ? 'loading' : user ? 'signed-in' : 'signed-out', getToken, signOut }),
    [user, getToken, signOut],
  );

  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>;
}
